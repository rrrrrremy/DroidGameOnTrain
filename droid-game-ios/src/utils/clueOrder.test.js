import { clueOrder } from './clueOrder';

const board = [
  ['C', 'R', 'A', 'N', 'E'],
  ['L', null, 'R', null, 'A'],
  ['A', 'L', 'O', 'E', 'S'],
  ['S', null, 'M', null, 'E'],
  ['H', 'O', 'A', 'R', 'D'],
];
const starter = [{ x: 0, y: 0, letter: 'C' }, { x: 2, y: 2, letter: 'O' }];
const key = (t) => `${t.x},${t.y}`;

describe('clueOrder', () => {
  it('gives the same order every time for the same board', () => {
    const a = clueOrder(board, starter).map(key);
    const b = clueOrder(board.map((r) => [...r]), starter.map((t) => ({ ...t }))).map(key);
    expect(a).toEqual(b);
  });

  it('covers every lettered square except the starting locked ones', () => {
    const order = clueOrder(board, starter);
    expect(order).toHaveLength(19);
    expect(new Set(order.map(key)).size).toBe(19);
    expect(order.map(key)).not.toContain('0,0');
    expect(order.map(key)).not.toContain('2,2');
    order.forEach(({ x, y, letter }) => expect(board[y][x]).toBe(letter));
  });

  it('does not use Math.random', () => {
    const spy = jest.spyOn(Math, 'random');
    clueOrder(board, starter);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('differs between boards', () => {
    const other = board.map((r) => [...r]);
    other[4] = ['H', 'O', 'A', 'R', 'S'];
    expect(clueOrder(other, starter).map(key)).not.toEqual(clueOrder(board, starter).map(key));
  });
});
