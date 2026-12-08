import { execLocalCommand } from "./localhostService";
import { execCommand } from "./sshService";

export type AgentTarget = "vps" | "localhost";
export type AgentShell = (command: string, timeoutMs: number) => Promise<{ stdout: string; stderr: string; exitCode: number }>;

export interface AgentCheckpoint {
  directory: string;
  workspace: string;
  edits: Array<{ file: string; record: string }>;
}

export interface AgentRollbackItem {
  file: string;
  record: string;
  before: string;
  after: string;
}

const quote = (text: string) => "'" + text.replace(/'/g, "'\\''") + "'";

export function workspaceLocation(path: string): string {
  if (path === "~") return '"$HOME"';
  if (path.startsWith("~/")) return '"$HOME"/' + quote(path.slice(2));
  return quote(path);
}

export function agentShell(target: AgentTarget, sessionId: string, signal?: AbortSignal): AgentShell {
  return (command, timeoutMs) => {
    if (signal?.aborted) throw new Error("Command cancelled.");
    return target === "localhost"
      ? execLocalCommand(command, timeoutMs)
      : execCommand(sessionId, command, timeoutMs, signal);
  };
}

const FILE_STATE = [
  'file_state() {',
  '  if [ -L "$1" ]; then return 1; fi',
  '  if [ ! -e "$1" ]; then printf "%s" missing; return; fi',
  '  [ -f "$1" ] || return 1',
  '  [ "$(stat -c %s -- "$1")" -le 65536 ] || { echo "Agent file edits support files up to 64 KiB." >&2; return 1; }',
  '  attrs=$(stat -c "%a:%u:%g" -- "$1") || return 1',
  '  digest=$(sha256sum < "$1") || return 1',
  '  printf "%s:%s" "$attrs" "$(printf "%s" "$digest" | cut -d " " -f 1)"',
  '}',
].join("\n");

const STATE_PATTERN = /^(?:missing|[0-7]+:\d+:\d+:[a-f0-9]{64})$/;
const CHECKPOINT_PATTERN = /\/\.local\/state\/mshellmate\/run\.[a-zA-Z0-9]+$/;
const RECORD_PATTERN = /^edit\.[a-zA-Z0-9]+$/;

async function checked(shell: AgentShell, command: string): Promise<string> {
  const result = await shell("set -eu\numask 077\n" + FILE_STATE + "\n" + command, 20000);
  if (result.exitCode !== 0) {
    throw new Error((result.stderr || result.stdout).trim() || "The file changed or could not be accessed.");
  }
  return result.stdout;
}

function validatePath(path: string) {
  // Line breaks and control characters cannot be represented in the checkpoint preview.
  if (!path || [...path].some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) {
    throw new Error("Invalid workspace file path.");
  }
}

export async function resolveAgentWorkspace(shell: AgentShell, path: string): Promise<string> {
  const output = await checked(shell, 'cd -P ' + workspaceLocation(path) + ' && pwd -P');
  const workspace = output.replace(/\n$/, "");
  validatePath(workspace);
  if (!workspace.startsWith("/")) throw new Error("Could not resolve the workspace directory.");
  return workspace;
}

export async function readAgentEdit(shell: AgentShell, workspaceDir: string, requested: string) {
  validatePath(requested);
  const response = await checked(shell, [
    'cd -P ' + workspaceLocation(workspaceDir),
    'workspace=$(pwd -P)',
    'requested=' + quote(requested),
    '[ ! -L "$requested" ]',
    'file=$(realpath -m -- "$requested")',
    'root="$workspace"',
    'if [ "$root" = / ]; then root=""; fi',
    'case "$file" in "$root"/*) ;; *) exit 1 ;; esac',
    'case "$file" in */.git|*/.git/*) exit 1 ;; esac',
    'state=$(file_state "$file")',
    'size=0',
    'if [ "$state" != missing ]; then size=$(stat -c %s -- "$file"); fi',
    'printf "%s\\n%s\\n%s\\n%s\\n" "$workspace" "$file" "$state" "$size"',
    'if [ "$state" != missing ]; then cat -- "$file"; fi',
    '[ "$(file_state "$file")" = "$state" ]',
  ].join("\n"));
  const [workspace, file, state, size] = response.split("\n", 4);
  if (!workspace?.startsWith("/") || !file?.startsWith("/") || !state || !STATE_PATTERN.test(state) ||
      size === undefined || !/^\d+$/.test(size)) {
    throw new Error("Could not verify the file version.");
  }
  validatePath(workspace);
  validatePath(file);
  const content = response.slice(workspace.length + file.length + state.length + size.length + 4);
  if (content.includes("\uFFFD") || content.includes("\0") || new TextEncoder().encode(content).length !== Number(size)) {
    throw new Error("Could not read the complete UTF-8 file.");
  }
  return { workspace, file, state, content };
}

export async function createAgentCheckpoint(shell: AgentShell, workspace: string): Promise<AgentCheckpoint> {
  const directory = (await checked(shell, [
    'root="$HOME/.local/state/mshellmate"',
    'mkdir -p -- "$root"',
    'mktemp -d "$root/run.XXXXXXXXXXXX"',
  ].join("\n"))).trim();
  validatePath(directory);
  if (!directory.startsWith("/") || !CHECKPOINT_PATTERN.test(directory)) throw new Error("Could not create a recovery directory.");
  return { directory, workspace, edits: [] };
}

function checkpointFile(checkpoint: AgentCheckpoint, file: string): string {
  validatePath(file);
  validatePath(checkpoint.directory);
  validatePath(checkpoint.workspace);
  if (!CHECKPOINT_PATTERN.test(checkpoint.directory) || !checkpoint.directory.startsWith("/") ||
      !file.startsWith(checkpoint.workspace.replace(/\/$/, "") + "/")) {
    throw new Error("Invalid recovery record.");
  }
  return [
    'file=' + quote(file),
    'journal=' + quote(checkpoint.directory),
    '[ "$(realpath -e -- ' + quote(checkpoint.workspace) + ')" = ' + quote(checkpoint.workspace) + ' ]',
    '[ "$(realpath -m -- "$file")" = "$file" ]',
    '[ -d "$journal" ] && [ ! -L "$journal" ]',
  ].join("\n");
}

export async function writeAgentEdit(
  shell: AgentShell, checkpoint: AgentCheckpoint, edit: Awaited<ReturnType<typeof readAgentEdit>>, encoded: string,
  saveCheckpoint: (checkpoint: AgentCheckpoint) => Promise<void> | void
): Promise<void> {
  if (edit.workspace !== checkpoint.workspace) throw new Error("The workspace location changed.");
  if (encoded.length > 87384) throw new Error("Agent file edits support files up to 64 KiB.");
  const setup = checkpointFile(checkpoint, edit.file) + "\n";
  const guard = '[ "$(file_state "$file")" = ' + quote(edit.state) + ' ]';
  const record = (await checked(shell, setup + [
    guard,
    'record=$(mktemp -d "$journal/edit.XXXXXXXXXXXX")',
    'if [ -f "$file" ]; then cp -p -- "$file" "$record/before"; fi',
    '[ "$(file_state "$record/before")" = ' + quote(edit.state) + ' ]',
    guard,
    'printf "%s\\n" ' + quote(edit.state) + ' > "$record/before.state"',
    'basename -- "$record"',
  ].join("\n"))).trim();
  if (!RECORD_PATTERN.test(record)) throw new Error("Could not prepare the file recovery record.");
  checkpoint.edits.push({ file: edit.file, record });
  await saveCheckpoint({ ...checkpoint, edits: [...checkpoint.edits] });
  await checked(shell, setup + [
    'record="$journal/' + record + '"',
    guard,
    'parent=$(dirname -- "$file")',
    'mkdir -p -- "$parent"',
    'temp=$(mktemp "$parent/.mshellmate.XXXXXXXX")',
    'trap \'rm -f -- "$temp"\' EXIT',
    'if [ -f "$record/before" ]; then cp -p -- "$record/before" "$temp"; fi',
    'printf "%s" ' + quote(encoded) + ' | base64 -d > "$temp"',
    'file_state "$temp" > "$record/after.state"',
    guard,
    'mv -fT -- "$temp" "$file"',
  ].join("\n"));
}

export async function previewAgentRollback(shell: AgentShell, checkpoint: AgentCheckpoint): Promise<AgentRollbackItem[]> {
  const paths = new Map<string, string[]>();
  for (const { file, record } of checkpoint.edits) {
    if (!RECORD_PATTERN.test(record)) throw new Error("Invalid recovery record.");
    const records = paths.get(file) ?? [];
    records.push(record);
    paths.set(file, records);
  }
  const items: AgentRollbackItem[] = [];
  for (const [file, records] of paths) {
    const record = records[0]!;
    const response = await checked(shell, checkpointFile(checkpoint, file) + "\n" + [
      'before=$(cat "$journal/' + record + '/before.state")',
      'after="$before"',
      'current=$(file_state "$file")',
      'if [ "$current" = "$before" ]; then exit 0; fi',
      'for index in ' + records.join(" ") + '; do',
      '  part="$journal/$index"',
      '  if [ ! -s "$part/after.state" ]; then continue; fi',
      '  if [ "$(cat "$part/before.state")" != "$after" ]; then echo "File changed between agent edits." >&2; exit 1; fi',
      '  after=$(cat "$part/after.state")',
      'done',
      'if [ "$current" != "$after" ]; then echo "File changed after the agent edit." >&2; exit 1; fi',
      'printf "%s\\n%s\\n" "$before" "$after"',
    ].join("\n")).catch((error: Error) => { throw new Error(file + "\n" + error.message); });
    if (!response.trim()) continue;
    const [before, after] = response.trim().split("\n");
    if (!before || !after || !STATE_PATTERN.test(before) || !STATE_PATTERN.test(after)) throw new Error("Invalid file recovery state.");
    items.push({ file, record, before, after });
  }
  return items;
}

export async function applyAgentRollback(shell: AgentShell, checkpoint: AgentCheckpoint, items: AgentRollbackItem[]): Promise<void> {
  const current = await previewAgentRollback(shell, checkpoint);
  if (JSON.stringify(current) !== JSON.stringify(items)) throw new Error("Files changed after the preview. Review the rollback again.");
  for (const item of current) {
    const guard = '[ "$(file_state "$file")" = ' + quote(item.after) + ' ]';
    await checked(shell, checkpointFile(checkpoint, item.file) + "\n" + [
      guard,
      ...(item.before === "missing" ? ['rm -- "$file"'] : [
        'backup="$journal/' + item.record + '/before"',
        '[ "$(file_state "$backup")" = ' + quote(item.before) + ' ]',
        'temp=$(mktemp "$(dirname -- "$file")/.mshellmate.XXXXXXXX")',
        'trap \'rm -f -- "$temp"\' EXIT',
        'cp -p -- "$backup" "$temp"',
        guard,
        'mv -fT -- "$temp" "$file"',
      ]),
    ].join("\n")).catch((error: Error) => { throw new Error(item.file + "\n" + error.message); });
  }
}
