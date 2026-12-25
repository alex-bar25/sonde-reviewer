export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

class SondeError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
  }
}

export class ConfigError extends SondeError {
  constructor(message: string, options?: ErrorOptions) {
    super("CONFIG_ERROR", message, options);
  }
}

export class ProviderError extends SondeError {
  constructor(message: string, options?: ErrorOptions) {
    super("PROVIDER_ERROR", message, options);
  }
}

export class SecretScanError extends SondeError {
  constructor(message: string, options?: ErrorOptions) {
    super("SECRET_SCAN_ERROR", message, options);
  }
}

export class GitHubError extends SondeError {
  readonly status: number | undefined;

  constructor(message: string, status?: number, options?: ErrorOptions) {
    super("GITHUB_ERROR", message, options);
    this.status = status;
  }
}
