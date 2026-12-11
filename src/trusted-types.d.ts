// lib.dom has no Trusted Types yet: only what main.tsx and LegalPage.tsx call.
// TrustedHTML comes from @types/react.
type TrustedScriptURL = {};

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
