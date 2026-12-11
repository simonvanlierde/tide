// lib.dom has no Trusted Types yet: only what main.tsx and LegalPage.tsx call. Delete this file
// once lib.dom has them. TrustedHTML comes from @types/react.
// biome-ignore lint/suspicious/noEmptyInterface: an interface merges with lib.dom's when it lands.
interface TrustedScriptURL {}

interface TrustedTypePolicy {
  createHTML(input: string): TrustedHTML;
  createScriptURL(input: string): TrustedScriptURL;
}

interface Window {
  trustedTypes?: {
    createPolicy(
      name: string,
      rules: { createHTML?: (input: string) => string; createScriptURL?: (input: string) => string | null },
    ): TrustedTypePolicy;
  };
}
