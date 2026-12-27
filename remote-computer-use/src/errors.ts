export class Fault extends Error {
  readonly status: number;
  constructor(code: string, status = 409) {
    super(code);
    this.status = status;
  }
}
