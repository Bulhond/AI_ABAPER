import {
  Controller,
  Post,
  Get,
  Delete,
  Patch,
  Body,
  Param,
  Res,
  HttpCode,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { AgentService, AgentEvent } from '../agent/agent.service';
import { randomUUID } from 'crypto';

@Controller('api')
export class ChatController {
  private readonly logger = new Logger(ChatController.name);

  constructor(private agent: AgentService) {}

  /** List all sessions */
  @Get('sessions')
  listSessions() {
    return { sessions: this.agent.listSessions() };
  }

  /** Create a new session */
  @Post('sessions')
  createSession() {
    const id = randomUUID();
    this.agent.getOrCreateSession(id);
    return { sessionId: id };
  }

  /** Rename a session */
  @Patch('sessions/:sessionId')
  renameSession(
    @Param('sessionId') sessionId: string,
    @Body() body: { title: string },
  ) {
    this.agent.renameSession(sessionId, body.title);
    return { ok: true };
  }

  /** Send a message — SSE stream */
  @Post('sessions/:sessionId/chat')
  @HttpCode(200)
  async chat(
    @Param('sessionId') sessionId: string,
    @Body() body: { message: string },
    @Res() res: Response,
  ) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const send = (data: object) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    try {
      await this.agent.run(sessionId, body.message, (event: AgentEvent) => {
        switch (event.type) {
          case 'thinking':
            send({ type: 'thinking' });
            break;
          case 'tool_call':
            send({ type: 'tool_call', tool: event.tool, args: event.args });
            break;
          case 'tool_result':
            send({ type: 'tool_result', tool: event.tool, result: event.result.slice(0, 1000) });
            break;
          case 'answer':
            send({ type: 'answer', content: event.content });
            break;
        }
      });
    } catch (err) {
      send({ type: 'error', message: err.message });
    }

    send({ type: 'done' });
    res.end();
  }

  /** Get chat history */
  @Get('sessions/:sessionId/history')
  getHistory(@Param('sessionId') sessionId: string) {
    return { messages: this.agent.getHistory(sessionId) };
  }

  /** Clear messages but keep session */
  @Delete('sessions/:sessionId/messages')
  clearMessages(@Param('sessionId') sessionId: string) {
    this.agent.clearSession(sessionId);
    return { ok: true };
  }

  /** Delete session entirely */
  @Delete('sessions/:sessionId')
  deleteSession(@Param('sessionId') sessionId: string) {
    this.agent.deleteSession(sessionId);
    return { ok: true };
  }
}
