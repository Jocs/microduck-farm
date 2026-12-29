import type { Command, Duck, Operation, Receipt } from '../core/protocol'

export type Result = { stage: Receipt['stage'] | 'requested'; reason: string; op: Operation; id: string }
type Pending = { duck: string; op: Operation; timer: number; resolve: (result: Result) => void }
type Stop = { session: string; boot: number; gen: number; result: Promise<Result> }

// A reply completes one request. A successful stop lasts longer, until telemetry
// confirms a different control generation, boot or session.
export class CommandTracker {
  private pending = new Map<string, Pending>()
  private stops = new Map<string, Stop>()

  has(duck: string, op: Operation) {
    for (const request of this.pending.values()) {
      if (request.duck === duck && request.op === op) return true
    }
    return false
  }

  wait({ id, duck, op }: Command, timeoutMs: number, expire: (resolve: Pending['resolve']) => void) {
    return new Promise<Result>((resolve) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id)
        expire(resolve)
      }, timeoutMs)
      this.pending.set(id, { duck, op, timer, resolve })
    })
  }

  complete(duck: string, receipt: Receipt) {
    // A query returns the original receipt with the query's ID in replyTo.
    const id = receipt.replyTo || receipt.id
    const request = this.pending.get(id)
    if (request?.duck !== duck) return
    clearTimeout(request.timer)
    this.pending.delete(id)
    request.resolve(receipt)
    return { id, op: request.op }
  }

  rememberStop({ duck, session, gen }: Command, boot: number, result: Promise<Result>) {
    const stop = { session, boot, gen, result }
    this.stops.set(duck, stop)
    void result.then(({ stage }) => {
      // Allow an explicit retry without removing a newer stop.
      if (stage !== 'executed' && this.stops.get(duck) === stop) this.stops.delete(duck)
    })
  }

  stopFor({ id, boot, gen }: Duck, session: string | undefined) {
    const stop = this.stops.get(id)
    if (stop && stop.session === session && stop.boot === boot && stop.gen === gen) return stop.result
  }

  observe(duck: Duck, session: string | undefined) {
    if (this.stops.has(duck.id) && !this.stopFor(duck, session)) this.forgetStop(duck.id)
  }

  forgetStop(duck: string) {
    this.stops.delete(duck)
  }

  clear() {
    for (const request of this.pending.values()) clearTimeout(request.timer)
    this.pending.clear()
    this.stops.clear()
  }
}
