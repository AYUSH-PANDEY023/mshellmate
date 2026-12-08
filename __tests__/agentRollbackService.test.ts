import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  applyAgentRollback, createAgentCheckpoint, previewAgentRollback, readAgentEdit, writeAgentEdit,
  type AgentCheckpoint, type AgentShell,
} from "@/services/agentRollbackService";

const bash = process.platform === "win32"
  ? join(process.env.ProgramFiles ?? "C:/Program Files", "Git", "bin", "bash.exe")
  : "bash";
const bashTest = process.platform === "win32" && !existsSync(bash) ? test.skip : test;

bashTest("rolls back journaled files and stops when a file changes after the preview", async () => {
  const temp = realpathSync(tmpdir());
  const scratch = mkdtempSync(join(temp, "mshellmate-rollback-"));
  const file = (name: string) => join(scratch, "workspace", name);
  const shell: AgentShell = async (script) => {
    const result = spawnSync(bash, ["--noprofile", "--norc", "-s"], {
      cwd: scratch, input: 'export HOME="$PWD"\n' + script + "\n", encoding: "utf8",
    });
    if (result.error) throw result.error;
    return { stdout: result.stdout, stderr: result.stderr, exitCode: result.status ?? 1 };
  };
  try {
    mkdirSync(file(""));
    writeFileSync(file("existing.txt"), "operator edit before agent\n");
    writeFileSync(file("unrelated.txt"), "keep me\n");
    const initial = await readAgentEdit(shell, "~/workspace", "existing.txt");
    const checkpoint = await createAgentCheckpoint(shell, initial.workspace);
    let saved: AgentCheckpoint = checkpoint;
    const edit = async (name: string, text: string) => writeAgentEdit(
      shell, checkpoint, await readAgentEdit(shell, "~/workspace", name),
      Buffer.from(text).toString("base64"), (record) => { saved = record; }
    );
    await edit("existing.txt", "first edit\n");
    await edit("existing.txt", "last edit\n");
    await edit("new.txt", "new file\n");
    const preview = await previewAgentRollback(shell, saved);
    expect(preview).toHaveLength(2);

    writeFileSync(file("existing.txt"), "operator edit after preview\n");
    await expect(applyAgentRollback(shell, saved, preview)).rejects.toThrow("File changed after the agent edit.");
    expect(readFileSync(file("new.txt"), "utf8")).toBe("new file\n");

    writeFileSync(file("existing.txt"), "last edit\n");
    await applyAgentRollback(shell, saved, preview);
    expect(readFileSync(file("existing.txt"), "utf8")).toBe("operator edit before agent\n");
    expect(readFileSync(file("unrelated.txt"), "utf8")).toBe("keep me\n");
    expect(existsSync(file("new.txt"))).toBe(false);
    expect(await previewAgentRollback(shell, saved)).toEqual([]);
  } finally {
    if (dirname(realpathSync(scratch)) === temp) rmSync(scratch, { recursive: true, force: true });
  }
}, 20000);
