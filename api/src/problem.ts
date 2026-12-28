import type { FastifyReply } from 'fastify';

/** RFC 9457 problem details. Extra members (e.g. retryAt) are allowed by the spec. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  detail?: string;
  [extra: string]: unknown;
}

export class HttpProblem extends Error {
  constructor(
    public status: number,
    public title: string,
    public detail?: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(detail ?? title);
  }
}

export function sendProblem(reply: FastifyReply, p: { status: number; title: string; detail?: string; extra?: Record<string, unknown> }) {
  const body: Problem = { type: 'about:blank', title: p.title, status: p.status, ...(p.detail ? { detail: p.detail } : {}), ...p.extra };
  return reply.code(p.status).type('application/problem+json').send(body);
}
