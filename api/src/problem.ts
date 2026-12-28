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

const TITLES: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  500: 'Internal Server Error',
  503: 'Service Unavailable',
};

/** A problem body for an answer that isn't sent through Fastify (the Eltam check's refusals). */
export const problemBody = (status: number, detail: string): Problem => ({
  type: 'about:blank',
  title: TITLES[status] ?? 'Error',
  status,
  detail,
});
