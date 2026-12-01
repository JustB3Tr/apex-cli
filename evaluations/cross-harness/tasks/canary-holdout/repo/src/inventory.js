export class Inventory {
  constructor() { this.stock = new Map(); }
  add(sku, qty) { this.stock.set(sku, (this.stock.get(sku) || 0) + qty); }
  remove(sku, qty) {
    const have = this.stock.get(sku) || 0;
    if (qty >= have) return false;
    this.stock.set(sku, have - qty);
    return true;
  }
  count(sku) { return this.stock.get(sku) || 0; }
}
