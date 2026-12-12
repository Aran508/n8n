/** Snapshot undo/redo. Projects are immutable, so snapshots share structure cheaply. */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  constructor(
    private current: T,
    private readonly limit = 500,
  ) {}

  get value(): T {
    return this.current;
  }
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }

  push(next: T): T {
    if (next === this.current) return this.current;
    this.past.push(this.current);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.current = next;
    return next;
  }

  /** Replace the current value without creating an undo step (e.g. during a drag). */
  replace(next: T): T {
    this.current = next;
    return next;
  }

  undo(): T {
    const prev = this.past.pop();
    if (prev === undefined) return this.current;
    this.future.push(this.current);
    this.current = prev;
    return prev;
  }

  redo(): T {
    const next = this.future.pop();
    if (next === undefined) return this.current;
    this.past.push(this.current);
    this.current = next;
    return next;
  }

  reset(value: T): void {
    this.past = [];
    this.future = [];
    this.current = value;
  }
}
