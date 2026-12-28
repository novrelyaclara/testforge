import * as http from 'node:http';
import { AddressInfo } from 'node:net';

/**
 * TEST DOUBLE. Speaks Ollama's HTTP protocol with scripted replies so the
 * client and pipeline can be tested without a model. Never shipped or used by
 * the extension, the demo or the benchmark.
 */
export interface FakeOllama {
  url: string;
  /** Bodies of every /api/chat request received. */
  requests: { model: string; format: object; messages: { role: string; content: string }[] }[];
  close(): Promise<void>;
}

export type Reply = string | { status: number; body: object } | 'hang' | 'endless';

export async function startFakeOllama(replies: Reply[], models: object[] = [{ name: 'qwen2.5-coder:7b', size: 4_700_000_000 }]): Promise<FakeOllama> {
  const requests: FakeOllama['requests'] = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      if (request.url === '/api/version') return response.end(JSON.stringify({ version: '0.0.0-test' }));
      if (request.url === '/api/tags') return response.end(JSON.stringify({ models }));
      requests.push(JSON.parse(body));
      const reply = replies.shift();
      if (reply === 'hang') return response.write(`${JSON.stringify({ message: { content: 'x' }, done: false })}\n`);
      if (reply === 'endless') return response.end(`${JSON.stringify({ message: { content: 'again '.repeat(50) }, done: true, done_reason: 'length' })}\n`);
      if (reply === undefined) return response.writeHead(500).end(JSON.stringify({ error: 'no scripted reply left' }));
      if (typeof reply !== 'string') return response.writeHead(reply.status).end(JSON.stringify(reply.body));
      // Split mid-line and mid-character to exercise stream reassembly.
      const lines = [...(reply.match(/[\s\S]{1,40}/g) ?? [])].map((content) => JSON.stringify({ message: { content }, done: false }));
      const data = Buffer.from([...lines, JSON.stringify({ done: true, done_reason: 'stop' })].join('\n') + '\n');
      for (let i = 0; i < data.length; i += 97) response.write(data.subarray(i, i + 97));
      return response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}

export const asReply = (code: string) => JSON.stringify({ behaviours: ['scripted'], test_code: code });
