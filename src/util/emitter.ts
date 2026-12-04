/** Minimal vscode-free event emitter; its `event` is call-compatible with `vscode.Event<T>`. */
export interface Disposable { dispose(): void }
export type Event<T> = (listener: (e: T) => unknown) => Disposable;

export class Emitter<T> implements Disposable {
  private listeners = new Set<(e: T) => unknown>();

  readonly event: Event<T> = listener => {
    this.listeners.add(listener);
    return { dispose: () => { this.listeners.delete(listener); } };
  };

  fire(e: T): void {
    for (const l of [...this.listeners]) {
      try { l(e); } catch (err) { console.error(err); }
    }
  }

  dispose(): void { this.listeners.clear(); }
}
