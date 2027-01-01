// A port nobody uses, from the system. A random number can hit one that is taken, or one that browsers and
// fetch() refuse to open (6566, 6665-6669, 6697): the test then waits for a server it can never reach.
import net from 'node:net';

export const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
