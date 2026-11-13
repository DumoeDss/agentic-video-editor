// A TCP port on 127.0.0.1 that nothing listens on, for the preview servers the acceptance scripts
// start: the system picks it (a fixed range could hit a server someone else left running).
import net from 'node:net';

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
}
