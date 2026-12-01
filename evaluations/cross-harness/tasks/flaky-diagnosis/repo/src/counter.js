let value = 0;
export function increment() {
  setTimeout(() => { value += 1; }, Math.random() * 30);
}
export function flush() { return Promise.resolve(); }
export function current() { return value; }
export function reset() { value = 0; }
