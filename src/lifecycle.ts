/** Tracks cleanup callbacks and disposes them in reverse registration order. */
export class ResourceScope {
  private closed = false;
  private resources = new Set<() => void>();

  get disposed(): boolean {
    return this.closed;
  }

  add(dispose: () => void): () => void {
    let active = true;
    const release = () => {
      if (!active) return;
      active = false;
      this.resources.delete(release);
      dispose();
    };
    if (this.closed) release();
    else this.resources.add(release);
    return release;
  }

  dispose = (): void => {
    if (this.closed) return;
    this.closed = true;
    const errors: unknown[] = [];
    for (const release of [...this.resources].reverse()) {
      try {
        release();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length) {
      throw new AggregateError(errors, 'Resource cleanup failed');
    }
  };
}

export interface ResourceOwner {
  effect?(fn: () => (() => void) | void): unknown;
}

export function ownedScope(owner?: ResourceOwner): ResourceScope {
  const scope = new ResourceScope();
  owner?.effect?.(() => scope.dispose);
  return scope;
}
