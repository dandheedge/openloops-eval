/** Base error of this package. Every error it throws is an `EvalPatchError`. */
export class EvalPatchError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'EvalPatchError';
    }
}
