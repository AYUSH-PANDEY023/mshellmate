jest.mock("../src/services/sshService", () => ({
  execCommand: jest.fn(),
}));

jest.mock("../src/services/secureStorage", () => ({
  SecureStorage: {
    geminiApiKey: () => "gemini_api_key",
    getSecret: jest.fn(async () => "AIzaTestKey1234567890"),
    setSecret: jest.fn(async () => {}),
  },
}));

import { execCommand } from "../src/services/sshService";
import { runAutonomousAgent, type AgentApprovalRequest, type AgentStep } from "../src/services/agentService";

const mockExec = execCommand as jest.Mock;

describe("MshellMate Autonomous Agent Engine", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test("self-heals when build fails, patches bug, retries build, and succeeds", async () => {
    let fetchTurn = 0;
    const mockFetch = jest.fn(async () => {
      fetchTurn++;
      if (fetchTurn === 1) {
        return {
          ok: true,
          json: async () => ({
            candidates: [{
              content: {
                role: "model",
                parts: [{ functionCall: { name: "run_command", args: { command: "npm run build" } } }],
              },
            }],
          }),
        };
      }
      if (fetchTurn === 2) {
        return {
          ok: true,
          json: async () => ({
            candidates: [{
              content: {
                role: "model",
                parts: [{ functionCall: { name: "patch_file", args: { path: "src/app.ts", find: "const x: number = 'bad';", replace: "const x: number = 42;" } } }],
              },
            }],
          }),
        };
      }
      if (fetchTurn === 3) {
        return {
          ok: true,
          json: async () => ({
            candidates: [{
              content: {
                role: "model",
                parts: [{ functionCall: { name: "run_command", args: { command: "npm run build" } } }],
              },
            }],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          candidates: [{
            content: {
              role: "model",
              parts: [{ text: "Fixed TypeScript error in src/app.ts and verified build passes." }],
            },
          }],
        }),
      };
    });
    (global as any).fetch = mockFetch;

    let buildCount = 0;
    mockExec.mockImplementation(async (_sid: string, cmd: string) => {
      if (cmd.includes("npm run build")) {
        buildCount++;
        return buildCount === 1
          ? { stdout: "", stderr: "src/app.ts(1,7): error TS2322: Type 'string' is not assignable to type 'number'.", exitCode: 2 }
          : { stdout: "Build succeeded", stderr: "", exitCode: 0 };
      }
      if (cmd.includes("cat 'src/app.ts'")) {
        return { stdout: "const x: number = 'bad';", stderr: "", exitCode: 0 };
      }
      if (cmd.includes("git tag -f")) {
        return { stdout: "TAG:mshellmate-pre-123", stderr: "", exitCode: 0 };
      }
      return { stdout: "", stderr: "", exitCode: 0 };
    });

    const steps: AgentStep[] = [];
    let snapTag = "";
    const res = await runAutonomousAgent({
      sessionId: "sess_1",
      goal: "Fix build error",
      config: { provider: "gemini", model: "gemini-2.5-flash", mode: "auto", workspaceDir: "~/demo" },
      callbacks: {
        onStep: (s) => steps.push(s),
        onUpdateStep: () => {},
        onRequestApproval: async () => true,
        onRollbackAvailable: (t) => { snapTag = t; },
      },
    });

    expect(res.editsMade).toBe(1);
    expect(buildCount).toBe(2);
    expect(snapTag).toBe("mshellmate-pre-123");
    expect(res.finalSummary).toContain("Fixed TypeScript error");
    expect(res.context.geminiContents.length).toBeGreaterThan(2);
  });

  test("blocks critical destructive commands for explicit approval even in Full-Auto mode", async () => {
    let fetchTurn = 0;
    (global as any).fetch = jest.fn(async () => {
      fetchTurn++;
      if (fetchTurn === 1) {
        return {
          ok: true,
          json: async () => ({
            candidates: [{
              content: {
                role: "model",
                parts: [{ functionCall: { name: "run_command", args: { command: "rm -rf /var/data" } } }],
              },
            }],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          candidates: [{ content: { role: "model", parts: [{ text: "Aborted destructive command per user." }] } }],
        }),
      };
    });

    const approvals: AgentApprovalRequest[] = [];
    await runAutonomousAgent({
      sessionId: "sess_1",
      goal: "Clean old files",
      config: { provider: "gemini", model: "gemini-2.5-flash", mode: "auto", workspaceDir: "~/demo" },
      callbacks: {
        onStep: () => {},
        onUpdateStep: () => {},
        onRequestApproval: async (req) => {
          approvals.push(req);
          return false; // user rejects
        },
      },
    });

    expect(approvals.length).toBe(1);
    expect(approvals[0]?.riskLevel).toBe("critical");
    expect(mockExec).not.toHaveBeenCalled();
  });
});
