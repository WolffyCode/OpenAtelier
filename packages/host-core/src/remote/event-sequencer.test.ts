import { describe, expect, test } from 'vitest';
import { EventSequencer } from './event-sequencer.ts';

describe('序号来源是 source 的话题', () => {
  test('开场之前推的先攒着；开场之后丢掉 seq 不比开场新的，其余按顺序发，prevSeq 接得上', () => {
    const sequencer = new EventSequencer('source');
    expect(sequencer.accept('a', { epoch: 'e1', seq: 4 })).toBeUndefined();
    expect(sequencer.accept('b', { epoch: 'e1', seq: 5 })).toBeUndefined();
    expect(sequencer.accept('c', { epoch: 'e1', seq: 6 })).toBeUndefined();
    expect(sequencer.start({ epoch: 'e1', seq: 5 })).toEqual([
      { epoch: 'e1', prevSeq: 5, seq: 6, data: 'c' },
    ]);
    expect(sequencer.accept('c again', { epoch: 'e1', seq: 6 })).toBeUndefined();
    expect(sequencer.accept('d', { epoch: 'e1', seq: 8 })).toEqual({
      epoch: 'e1',
      prevSeq: 6,
      seq: 8,
      data: 'd',
    });
  });

  test('换了 epoch 的照发，prevSeq 是这条订阅上一条的 seq（照内部引擎）', () => {
    const sequencer = new EventSequencer('source');
    sequencer.start({ epoch: 'e1', seq: 9 });
    expect(sequencer.accept('x', { epoch: 'e2', seq: 1 })).toEqual({
      epoch: 'e2',
      prevSeq: 9,
      seq: 1,
      data: 'x',
    });
  });

  test('推事件不给位置：实现没守契约，报错', () => {
    const sequencer = new EventSequencer('source');
    expect(() => sequencer.accept('x', undefined)).toThrow(/位置/);
  });
});

test('序号来源是 host 的话题：从开场接着编号，不看实现给的位置', () => {
  const sequencer = new EventSequencer('host');
  expect(sequencer.accept('before', undefined)).toBeUndefined();
  expect(sequencer.start({ epoch: 'run-1', seq: 0 })).toEqual([
    { epoch: 'run-1', prevSeq: 0, seq: 1, data: 'before' },
  ]);
  expect(sequencer.accept('after', { epoch: 'ignored', seq: 99 })).toEqual({
    epoch: 'run-1',
    prevSeq: 1,
    seq: 2,
    data: 'after',
  });
});
