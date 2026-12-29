import { describe, expect, it } from 'vitest';
import { abortPour, configurePump, pour, pumpOff, pumpOn, setPumpDirection } from './BLECommands';

describe('BLE pump commands', () => {
  it('reverse manual run (used by Clean Up) is PUMP:ON:<n>:B', () => {
    expect(pumpOn(1, 'B')).toBe('PUMP:ON:1:B');
    expect(pumpOn(8, 'B')).toBe('PUMP:ON:8:B');
    expect(pumpOn(2, 'F')).toBe('PUMP:ON:2:F');
  });

  it('optional duration for manual runs', () => {
    expect(pumpOn(3, 'B', 5000)).toBe('PUMP:ON:3:B:5000');
  });

  it('forward timed pours use POUR', () => {
    expect(pour([{ pumpNo: 1, ms: 3000 }])).toBe('POUR:1:3000');
    expect(pour([{ pumpNo: 1, ms: 100 }, { pumpNo: 2, ms: 5000 }])).toBe('POUR:1:100,2:5000');
  });

  it('stop / direction / calibration formats', () => {
    expect(abortPour()).toBe('POUR:ABORT');
    expect(pumpOff(4)).toBe('PUMP:OFF:4');
    expect(setPumpDirection(2, 'B')).toBe('PUMP:DIR:2:B');
    expect(configurePump(1, 'PUMP1', 2)).toBe('PUMP:CFG:1:PUMP1:2');
  });
});
