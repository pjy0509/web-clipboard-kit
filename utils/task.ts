import {getGlobal, GlobalLike} from "./get-global";

type Settle<T> = (value: T) => void;
type Reject = (reason: unknown) => void;
type Handler = () => void;

const GLOBAL: GlobalLike = getGlobal();

function later(handler: Handler): void {
    if (typeof GLOBAL.setTimeout === 'function') GLOBAL.setTimeout(handler, 0);
    else handler();
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
    return value !== null && (typeof value === 'object' || typeof value === 'function') && typeof (value as PromiseLike<unknown>).then === 'function';
}

/**
 * A Promises/A+ stand-in for engines without `Promise` (IE 9–11, old WebKit): `then`, `catch` and `finally`,
 * each settling on a later tick. It cannot be `await`ed, which those engines cannot do anyway.
 */
function createThenable<T>(executor: (resolve: Settle<T>, reject: Reject) => void): Promise<T> {
    let state: 'pending' | 'fulfilled' | 'rejected' = 'pending';
    let outcome: unknown = undefined;
    const waiting: Handler[] = [];

    function settle(next: 'fulfilled' | 'rejected', value: unknown): void {
        if (state !== 'pending') return;

        state = next;
        outcome = value;

        for (let i: number = 0; i < waiting.length; i++) later(waiting[i]);

        waiting.length = 0;
    }

    function resolve(value: unknown): void {
        if (state !== 'pending') return;

        if (isThenable(value)) {
            let called: boolean = false;

            try {
                value.then(function (inner: unknown): void {
                    if (called) return;

                    called = true;
                    resolve(inner);
                }, function (reason: unknown): void {
                    if (called) return;

                    called = true;
                    settle('rejected', reason);
                });
            } catch (error: unknown) {
                if (!called) settle('rejected', error);
            }

            return;
        }

        settle('fulfilled', value);
    }

    try {
        executor(resolve as Settle<T>, function (reason: unknown): void {
            settle('rejected', reason);
        });
    } catch (error: unknown) {
        settle('rejected', error);
    }

    const thenable: Record<string, unknown> = {
        then: function (onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown): Promise<unknown> {
            return createThenable(function (nextResolve: Settle<unknown>, nextReject: Reject): void {
                function run(): void {
                    const callback: ((value: unknown) => unknown) | undefined = state === 'fulfilled' ? onFulfilled : onRejected;

                    if (typeof callback !== 'function') {
                        if (state === 'fulfilled') nextResolve(outcome);
                        else nextReject(outcome);

                        return;
                    }

                    try {
                        nextResolve(callback(outcome));
                    } catch (error: unknown) {
                        nextReject(error);
                    }
                }

                if (state === 'pending') waiting.push(run);
                else later(run);
            });
        },
        catch: function (onRejected?: (reason: unknown) => unknown): Promise<unknown> {
            return (thenable.then as Function)(undefined, onRejected);
        },
        finally: function (onFinally?: () => void): Promise<unknown> {
            return (thenable.then as Function)(function (value: unknown): unknown {
                if (typeof onFinally === 'function') onFinally();

                return value;
            }, function (reason: unknown): unknown {
                if (typeof onFinally === 'function') onFinally();

                throw reason;
            });
        },
    };

    return thenable as unknown as Promise<T>;
}

/** A native `Promise` where the engine has one, else the stand-in. */
export function createTask<T>(executor: (resolve: Settle<T>, reject: Reject) => void): Promise<T> {
    if (typeof GLOBAL.Promise === 'function') return new GLOBAL.Promise<T>(executor);

    return createThenable<T>(executor);
}

export function resolvedTask<T>(value: T): Promise<T> {
    return createTask<T>(function (resolve: Settle<T>): void {
        resolve(value);
    });
}

export function rejectedTask<T>(reason: unknown): Promise<T> {
    return createTask<T>(function (_: Settle<T>, reject: Reject): void {
        reject(reason);
    });
}
