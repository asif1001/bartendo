import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BluetoothManager } from './bluetooth/BluetoothManager';
import { LINGER_MS, watchPumps } from './pumpActivity';

/** The real manager with a stand-in for the radio. */
async function setup() {
  const manager = new BluetoothManager(
    { onRememberDevice: () => undefined, onGetRememberedDevice: () => null, onGetPump: () => undefined } as never,
    { rememberDevice: false, autoReconnect: false } as never,
  );
  await vi.advanceTimersByTimeAsync(10);
  const write = vi.fn(async (_: string) => undefined);
  (manager as unknown as { transport: unknown }).transport = {
    connect: async () => undefined,
    disconnect: async () => undefined,
    isConnected: () => true,
    getConnectedName: () => 'Bar',
    write,
  };
  await manager.connect('id');
  let on = false;
  const stop = watchPumps(manager, (running) => (on = running));
  const send = async (command: string) => {
    const done = manager.sendCommand(command).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(200);
    await done;
  };
  return { manager, write, send, stop, isOn: () => on };
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it('is on until the longest pump of a pour has stopped', async () => {
  const { send, isOn } = await setup();
  await send('PUMP:DIR:1:F');
  expect(isOn()).toBe(false);
  await send('POUR:1:90000');
  await send('POUR:2:20000,3:30000');
  await wait(89_000);
  expect(isOn()).toBe(true);
  await wait(1_000 + LINGER_MS);
  expect(isOn()).toBe(false);
});

it('bridges the gap between two runs, and turns off after a stop', async () => {
  const { send, isOn } = await setup();
  await send('POUR:1:1000');
  await wait(3_000);
  await send('PUMP:DIR:1:B');
  await send('POUR:1:60000');
  await wait(LINGER_MS + 1_000);
  expect(isOn()).toBe(true);
  await send('POUR:ABORT');
  await wait(LINGER_MS);
  expect(isOn()).toBe(false);
});

it('follows manual runs: open ended, replaced, and switched off', async () => {
  const { send, isOn } = await setup();
  await send('POUR:1:300000');
  await send('PUMP:ON:2:F');
  await wait(119_000);
  expect(isOn()).toBe(true);
  await wait(1_000 + LINGER_MS);
  expect(isOn()).toBe(false);
  await send('PUMP:ON:2:B');
  await send('PUMP:OFF:2');
  await wait(LINGER_MS);
  expect(isOn()).toBe(false);
});

it('ignores a command the machine never got, and turns off on disconnect', async () => {
  const { manager, write, send, isOn } = await setup();
  write.mockRejectedValueOnce(new Error('write failed'));
  await send('POUR:1:60000');
  expect(isOn()).toBe(false);
  await send('POUR:1:60000');
  expect(isOn()).toBe(true);
  await manager.disconnect();
  await wait(LINGER_MS);
  expect(isOn()).toBe(false);
});

it('turns off when the app stops watching', async () => {
  const { send, stop, isOn } = await setup();
  await send('POUR:1:60000');
  stop();
  expect(isOn()).toBe(false);
});
