export {};

declare global {
  interface Window {
    RustFSPostHog?: {
      capture(event: "$pageview" | "install_command_copy", path: string, properties?: Record<string, string>): void;
      reset(): void;
    };
  }
}
