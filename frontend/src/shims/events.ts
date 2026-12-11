// A small EventEmitter for the browser build, standing in for Node's `events`
// where Mesh's dependencies subclass it at load time.

type Listener = (...args: unknown[]) => void;

export class EventEmitter {
  private _events = new Map<string | symbol, Listener[]>();

  on(name: string | symbol, f: Listener): this {
    this._events.set(name, [...(this._events.get(name) ?? []), f]);
    return this;
  }
  addListener(name: string | symbol, f: Listener): this {
    return this.on(name, f);
  }
  prependListener(name: string | symbol, f: Listener): this {
    this._events.set(name, [f, ...(this._events.get(name) ?? [])]);
    return this;
  }
  once(name: string | symbol, f: Listener): this {
    const once: Listener = (...args) => {
      this.off(name, once);
      f(...args);
    };
    return this.on(name, once);
  }
  off(name: string | symbol, f: Listener): this {
    this._events.set(name, (this._events.get(name) ?? []).filter((g) => g !== f));
    return this;
  }
  removeListener(name: string | symbol, f: Listener): this {
    return this.off(name, f);
  }
  removeAllListeners(name?: string | symbol): this {
    if (name === undefined) this._events.clear();
    else this._events.delete(name);
    return this;
  }
  emit(name: string | symbol, ...args: unknown[]): boolean {
    const fs = this._events.get(name) ?? [];
    for (const f of fs) f(...args);
    return fs.length > 0;
  }
  listeners(name: string | symbol): Listener[] {
    return [...(this._events.get(name) ?? [])];
  }
  listenerCount(name: string | symbol): number {
    return this._events.get(name)?.length ?? 0;
  }
  setMaxListeners(): this {
    return this;
  }
}

export default EventEmitter;
