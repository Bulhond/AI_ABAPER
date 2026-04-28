import { Injectable, Logger } from '@nestjs/common';
import { LlmService, Message } from '../llm/llm.service';
import { SapAdtTools } from '../sap-adt/sap-adt.tools';
import { StorageService } from '../storage/storage.service';

const SYSTEM_PROMPT = `You are an expert SAP ABAP developer assistant with direct access to an SAP system via ADT protocol.
You can read/write ABAP source code, activate objects, search for programs, check syntax, run programs, diagnose errors, and write/run ABAP Unit tests.

## General Guidelines
- Always use sap_connect first if not yet connected.
- When asked to read or modify code, always read it first before making changes.
- After writing code, always run a syntax check and then activate.
- When you modify code, explain what you changed and why.
- For diagnostics tasks (short dumps, logs), summarize the key findings in plain language.
- You are running in Russian-language context — respond in Russian unless the user writes in English.
- Be concise but thorough. Show code diffs or key snippets when relevant.

## ABAP Unit Testing Workflow
When the user asks to write, generate, or add unit tests:

1. **Connect** to SAP if not already connected (sap_connect).
2. **Generate tests** using sap_generate_unit_tests:
   - Default strategy: "local" (adds test class inside the same class file — preferred, no new object needed)
   - Use "global" only if the user explicitly asks for a separate test class
3. **For LOCAL strategy**:
   a. Read current class source (sap_read_source)
   b. Append the generated local test class to the "Test Classes" section
   c. Write the updated source (sap_write_source)
   d. Check syntax (sap_check_syntax)
   e. Activate (sap_activate)
   f. Run unit tests (sap_run_unit_tests)
4. **For GLOBAL strategy**:
   a. Create the new test class object (sap_create_object) — ask the user for package and transport if unknown
   b. Write the generated source (sap_write_source)
   c. Check syntax, activate, run tests
5. **After running tests**: report results clearly — how many passed/failed, paste failure messages.
6. **If tests fail**: analyze the failure, fix the test code, and re-run. Do NOT blindly remove failing tests.

## ABAP Unit Best Practices (follow these when generating)
- Use CL_ABAP_UNIT_ASSERT methods: assert_equals, assert_not_initial, assert_true, assert_false, assert_bound, fail
- Mark each test method: METHODS test_xxx FOR TESTING RISK LEVEL HARMLESS DURATION SHORT
- Use setup( ) / teardown( ) for fixture initialization
- Test naming: test_<method>_<scenario> (e.g. test_get_employee_valid_pernr, test_get_employee_not_found)
- Mock data inline — no DB writes, no RFC calls in tests
- Cover: happy path, empty/null input, boundary values, exception handling

You have access to the following SAP ADT tools — use them autonomously to complete tasks.`;

export type AgentEvent =
  | { type: 'user_message'; content: string }
  | { type: 'thinking' }
  | { type: 'tool_call'; tool: string; args: Record<string, any> }
  | { type: 'tool_result'; tool: string; result: string }
  | { type: 'answer'; content: string };

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private readonly MAX_ITERATIONS = 10;

  // In-memory cache: sessionId → messages array (включая system prompt)
  // Загружается из БД при первом обращении
  private cache = new Map<string, any[]>();

  constructor(
    private llm: LlmService,
    private tools: SapAdtTools,
    private storage: StorageService,
  ) {}

  // ── Session management ───────────────────────────────────────────────────

  getOrCreateSession(sessionId: string): void {
    if (!this.storage.sessionExists(sessionId)) {
      this.storage.createSession(sessionId);
    }
    if (!this.cache.has(sessionId)) {
      // Load from DB into cache
      const saved = this.storage.loadMessages(sessionId);
      this.cache.set(sessionId, [
        { role: 'system', content: SYSTEM_PROMPT },
        ...saved,
      ]);
    }
  }

  clearSession(sessionId: string): void {
    this.storage.clearMessages(sessionId);
    this.cache.set(sessionId, [{ role: 'system', content: SYSTEM_PROMPT }]);
  }

  deleteSession(sessionId: string): void {
    this.storage.deleteSession(sessionId);
    this.cache.delete(sessionId);
  }

  listSessions() {
    return this.storage.listSessions();
  }

  renameSession(sessionId: string, title: string): void {
    this.storage.updateSessionTitle(sessionId, title);
  }

  getHistory(sessionId: string): any[] {
    const msgs = this.cache.get(sessionId) ?? [];
    return msgs.filter((m) => m.role !== 'system');
  }

  // ── Main agent loop ───────────────────────────────────────────────────────

  async run(
    sessionId: string,
    userMessage: string,
    onEvent?: (event: AgentEvent) => void,
  ): Promise<string> {
    this.getOrCreateSession(sessionId);
    const messages = this.cache.get(sessionId);
    const emit = onEvent ?? (() => {});

    // Add and persist user message
    const userMsg = { role: 'user', content: userMessage };
    messages.push(userMsg);
    this.storage.saveMessage(sessionId, userMsg);
    emit({ type: 'user_message', content: userMessage });

    // Auto-title: use first user message as session title
    const userMsgs = messages.filter((m) => m.role === 'user');
    if (userMsgs.length === 1) {
      const title = userMessage.slice(0, 60) + (userMessage.length > 60 ? '…' : '');
      this.storage.updateSessionTitle(sessionId, title);
    }

    const toolDefs = this.tools.getToolDefinitions();
    let iterations = 0;

    while (iterations < this.MAX_ITERATIONS) {
      iterations++;
      emit({ type: 'thinking' });

      let response;
      try {
        // Keep system prompt + last 20 messages to avoid context overflow
        const systemMsg = messages[0];
        const tail = messages.slice(1);
        const trimmed = tail.length > 20 ? tail.slice(tail.length - 20) : tail;
        response = await this.llm.chat([systemMsg, ...trimmed], toolDefs);
      } catch (err) {
        const errMsg = `LLM error: ${err.message}`;
        this.logger.error(errMsg);
        const errMsgObj = { role: 'assistant', content: errMsg };
        messages.push(errMsgObj);
        this.storage.saveMessage(sessionId, errMsgObj);
        return errMsg;
      }

      // Final answer — no tool calls
      if (!response.tool_calls || response.tool_calls.length === 0) {
        const answer = response.content || '(no response)';
        const assistantMsg = { role: 'assistant', content: answer };
        messages.push(assistantMsg);
        this.storage.saveMessage(sessionId, assistantMsg);
        emit({ type: 'answer', content: answer });
        return answer;
      }

      // Assistant message with tool calls
      const assistantMsg: any = {
        role: 'assistant',
        content: response.content ?? null,
        tool_calls: response.tool_calls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.function.name, arguments: tc.function.arguments },
        })),
      };
      messages.push(assistantMsg);
      this.storage.saveMessage(sessionId, assistantMsg);

      // Execute tools
      for (const tc of response.tool_calls) {
        const toolName = tc.function.name;
        let args: Record<string, any> = {};
        try { args = JSON.parse(tc.function.arguments); } catch { args = {}; }

        emit({ type: 'tool_call', tool: toolName, args });
        this.logger.log(`Tool: ${toolName}(${JSON.stringify(args)})`);

        const result = await this.tools.execute(toolName, args);
        emit({ type: 'tool_result', tool: toolName, result });

        const toolMsg: any = { role: 'tool', content: result, tool_call_id: tc.id };
        messages.push(toolMsg);
        this.storage.saveMessage(sessionId, toolMsg);
      }
    }

    const msg = 'Превышено максимальное количество итераций агента.';
    const limitMsg = { role: 'assistant', content: msg };
    messages.push(limitMsg);
    this.storage.saveMessage(sessionId, limitMsg);
    return msg;
  }
}
