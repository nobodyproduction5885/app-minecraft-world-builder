export class ValidationError extends Error {
    diagnostics;
    constructor(diagnostics) {
        super(diagnostics.map(d => `${d.path}: ${d.message}`).join('\n'));
        this.name = 'ValidationError';
        this.diagnostics = diagnostics;
    }
}
export function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
}
//# sourceMappingURL=types.js.map