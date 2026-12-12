/** The base URL of the documentation of Verve, in its repository. */
const docsBase = "https://github.com/gauthier-se/verve/blob/main/docs";

/** The pages of the documentation that the web app links to. */
export const docsLinks = {
  dockerOffSiteCopies: `${docsBase}/deployment/docker.md#off-site-copies`,
  binaryOffSiteCopies: `${docsBase}/deployment/binary.md#off-site-copies`,
  healthAutoExportGuide: `${docsBase}/guides/health-auto-export.md`,
} as const;
