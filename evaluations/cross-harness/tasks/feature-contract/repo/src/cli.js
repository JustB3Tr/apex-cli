const args = process.argv.slice(2);
const numbers = args.map(Number);
if (numbers.some((n) => !Number.isFinite(n))) { console.error('Numbers only'); process.exit(2); }
console.log(numbers.reduce((a, b) => a + b, 0));
