import http from 'node:http';
import { networkInterfaces } from 'node:os';
import type { Jasmine } from '../app.ts';
import { EngineError, toEngineError } from '../errors.ts';
import { registerTeam } from './desk.ts';
import { clientIp, errorBody, HANDLED, readBody, readJson, Reply, Router, send, statusFor, type Req } from './http.ts';

/** All a teammate's browser may load. Studio, its API and every other file are not on this server at all. */
const FILES = /^\/(?:desk\.html|app\.css|desk\.css|print\.css|favicon\.svg|js\/(?:team-desk|desk-view|api|ui|blossom|vine)\.js|print\/(?:edge-\w+|wash)\.webp|fonts\/[\w-]+\.woff2)$/;

type SendFile = (name: string, method: string, res: http.ServerResponse) => Promise<void>;

/** A server with the team page on it and nothing else, so sharing a handbook never puts Studio on the network. */
export function createTeamServer(app: Jasmine, sendFile: SendFile): http.Server {
  const router = new Router();
  registerTeam(router, app);
  const handle = async (req: http.IncomingMessage, res: http.ServerResponse) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    const url = new URL(req.url ?? '/', 'http://localhost');
    const method = req.method ?? 'GET';
    const match = router.match(method, url.pathname);
    if (match && 'route' in match && match.route.access === 'public') {
      if (req.headers['sec-fetch-site'] === 'cross-site') throw new EngineError('FORBIDDEN', 'Requests from other websites are not accepted');
      const r: Req = {
        method, path: url.pathname, url, params: match.params, query: url.searchParams, headers: req.headers, raw: req, res, scope: 'public', apiKey: undefined, ip: clientIp(req, false),
        json: <T>(limit = 20_000) => readJson(req, limit) as Promise<T>, bytes: (limit = 20_000) => readBody(req, limit),
      };
      const result = await match.route.handler(r);
      if (result === HANDLED) return;
      return result instanceof Reply ? send(res, result.status, result.body, result.headers) : send(res, 200, result);
    }
    if ((method === 'GET' || method === 'HEAD') && FILES.test(url.pathname)) return sendFile(url.pathname.slice(1), method, res);
    send(res, 404, errorBody(new EngineError('NOT_FOUND', 'Only the shared handbook page is here. Open the whole link you were sent.')));
  };
  return http.createServer((req, res) => {
    void handle(req, res).catch((error: unknown) => {
      if (res.headersSent) return void res.destroy();
      send(res, statusFor(toEngineError(error)), errorBody(error));
    });
  });
}

/** This computer's address on the local network, or null when it has none. */
function localAddress(): string | null {
  const found = Object.entries(networkInterfaces()).flatMap(([name, list]) => (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => ({ name, address: a.address })));
  // Docker and virtual machines add addresses nobody else can reach.
  return (found.find((a) => !/^(docker|br-|veth|vmnet|vboxnet|vEthernet|utun|tun|tap)/i.test(a.name)) ?? found[0])?.address ?? null;
}

export function teamDoor(app: Jasmine, port: number, sendFile: SendFile, host = '0.0.0.0') {
  let server: http.Server | undefined;
  return {
    async open(): Promise<void> {
      if (server) return;
      const next = createTeamServer(app, sendFile);
      await new Promise<void>((resolve, reject) => {
        next.once('error', (error: NodeJS.ErrnoException) => reject(new EngineError('CONFLICT', error.code === 'EADDRINUSE' ? `Another program is using port ${port}. Start Jasmine with TEAM_PORT set to a free port to share the handbook.` : `The team page could not be opened to the network: ${error.message}`)));
        next.listen(port, host, resolve);
      });
      server = next;
    },
    close(): void {
      server?.close();
      server?.closeAllConnections();
      server = undefined;
    },
    address(): string | null {
      const at = server?.address();
      const name = localAddress();
      return at && typeof at === 'object' && name ? `http://${name}:${at.port}` : null;
    },
  };
}
