import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createDashboard } from './server.mjs';

function defaultDataDirectory() {
  if (process.platform === 'win32') {
    return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'LifeDashboard');
  }
  return join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'life-dashboard');
}

function openBrowser(url) {
  const command = process.platform === 'win32' ? 'rundll32.exe' : 'xdg-open';
  const args = process.platform === 'win32' ? ['url.dll,FileProtocolHandler', url] : [url];
  const child = spawn(command, args, { stdio: 'ignore', windowsHide: true });
  child.on('error', () => console.error('Браузер не открылся автоматически. Адрес указан выше.'));
  child.unref();
}

async function main() {
  const { values } = parseArgs({ options: {
    lan: { type: 'boolean' }, open: { type: 'boolean' }, port: { type: 'string', default: '8787' },
    'data-dir': { type: 'string' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) {
    console.log('npm start -- [--port 8787] [--open] [--lan] [--data-dir ПАПКА]');
    return;
  }
  const port = Number(values.port);
  if (!/^\d+$/.test(values.port) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Порт должен быть целым числом от 1 до 65535.');
  }
  const dataDirectory = values['data-dir'] ? resolve(values['data-dir']) : defaultDataDirectory();
  const app = createDashboard({ dataPath: join(dataDirectory, 'dashboard.sqlite'), port, lan: values.lan });
  try {
    await app.listen();
  } catch (error) {
    await app.close();
    if (error.code === 'EADDRINUSE') throw new Error(`Порт ${port} занят. Открой уже запущенный дашборд или укажи другой порт.`);
    throw error;
  }
  const url = `http://127.0.0.1:${port}/`;
  console.log(`Дашборд жизни · ${url}`);
  console.log(`Данные · ${dataDirectory}`);
  if (values.lan) console.log('Режим домашней сети включён. Ссылки на экран просмотра доступны в настройках.');
  if (values.open) openBrowser(url);
  async function shutdown() {
    await app.close();
  }
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
