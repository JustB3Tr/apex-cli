export class Queue {
  constructor(capacity = 2) { this.items = []; this.capacity = capacity; }
  push(value) {
    this.items[this.items.length] = value;
    if (this.items.length > this.capacity) this.items.length = this.capacity;
  }
  shift() { return this.items.shift(); }
  peek() { return this.items[0]; }
  get size() { return this.items.length; }
}
