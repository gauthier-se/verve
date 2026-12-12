import { useTranslation } from "react-i18next";

import { CopyField } from "@/components/copy-field";

/** The path of the ingestion endpoint of Health Auto Export. */
const healthAutoExportPath = "/api/v1/ingest/health-auto-export";

/**
 * The URL that a REST API automation of Health Auto Export posts to: the
 * origin of the page, the one that the phone reaches.
 */
export function healthAutoExportUrl() {
  return `${window.location.origin}${healthAutoExportPath}`;
}

/**
 * The URL and the header to enter in a REST API automation of Health Auto
 * Export, each with a copy button. The header carries `token`.
 */
export function ConnectionFields({ token }: { token: string }) {
  const { t } = useTranslation();

  return (
    <>
      <CopyField
        label={t("healthAutoExport.connection.url")}
        value={healthAutoExportUrl()}
        copyLabel={t("healthAutoExport.connection.copyUrl")}
      />
      <CopyField
        label={t("healthAutoExport.connection.headerKey")}
        value="Authorization"
        copyLabel={t("healthAutoExport.connection.copyHeaderKey")}
      />
      <CopyField
        label={t("healthAutoExport.connection.headerValue")}
        value={`Bearer ${token}`}
        copyLabel={t("healthAutoExport.connection.copyHeaderValue")}
      />
    </>
  );
}
