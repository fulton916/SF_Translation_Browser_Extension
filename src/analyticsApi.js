// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or distribute this software without written permission.

// Reports, dashboards and report types (issue #138): what the lookup reads to name their Translation Workbench rows.
//
// The Analytics REST describes answer with the master text of the report's own parts (name, description, bucket
// fields, custom summary and row-level formulas, chart title) and of a dashboard (title, description, component
// header, subtitle and footer), also when the user views another language (dev org, French, checked live Dec 2026).
// Translations metadata cannot read those translations: a retrieve lists the report and dashboard with no text at
// API 67.0 and 68.0 (dev org, after saving French ones in Translation Workbench). The page markers (targetCapture.js
// analyticsTarget) say which part was clicked, so the translations are not needed.
// /analytics/reportTypes answers in the user's language: a custom report type's translated label is there.

import { API_VERSION, sfFetch, queryAll, soapCall, xmlValue, escapeXml, dropBlocks } from './sfApi.js';

const ID = /^[a-zA-Z0-9]{15,18}$/;
const API_NAME = /^[A-Za-z][A-Za-z0-9_]*$/;
const CACHE_TTL_MS = 5 * 60 * 1000;

function cached(cache, key, refresh, load) {
  const hit = cache.get(key);
  if (!refresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.promise;
  const promise = load();
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  return promise;
}

const list = (obj) => Object.entries(obj || {}).map(([key, v]) => ({ key, label: v?.label || null })).filter((x) => x.label);

/** /analytics/reports/{id}/describe → the report's own texts (master text). Pure, unit tested. */
export function reportShape(d) {
  const m = d?.reportMetadata;
  if (!m?.id) return null;
  const type = m.reportType?.type || null;
  return {
    id: m.id,
    name: m.name || null,
    developerName: m.developerName || null,
    description: m.description || null,
    reportType: type ? { type, label: m.reportType.label || null, custom: /__c$/.test(type) } : null,
    buckets: (m.buckets || []).map((b) => ({ key: b.developerName, label: b.label })).filter((b) => b.key && b.label),
    summaryFormulas: list(m.customSummaryFormula),
    rowFormulas: list(m.customDetailFormula),
    chartTitle: m.chart?.title || null,
    // The columns the chart groups by: their names are the chart's axis titles.
    chartGroupings: (m.chart?.groupings || []).filter((g) => typeof g === 'string'),
    // Column key → the field it shows, "Object.Field" or "Object.Relationship.Field" (fullyQualifiedName; dev org:
    // AMOUNT → Opportunity.Amount, CREATED → Opportunity.CreatedBy.Name). Bucket fields and formulas have none.
    columns: Object.fromEntries(
      Object.entries({ ...d.reportExtendedMetadata?.groupingColumnInfo, ...d.reportExtendedMetadata?.detailColumnInfo })
        .map(([key, c]) => [key, c?.fullyQualifiedName])
        .filter(([, q]) => /^[A-Za-z0-9_]+(\.[A-Za-z0-9_]+){1,2}$/.test(q || ''))
    ),
  };
}

/** /analytics/dashboards/{id}/describe → title, description and each component's texts (master text). Pure. */
export function dashboardShape(d) {
  if (!d?.id) return null;
  return {
    id: d.id,
    name: d.name || null,
    developerName: d.developerName || null,
    description: d.description || null,
    components: (d.components || []).map((c) => ({
      id: c.id,
      header: c.header || null,
      title: c.title || null,
      footer: c.footer || null,
      reportId: c.reportId || null,
      useReportChart: !!c.properties?.useReportChart,
    })),
  };
}

/** /analytics/reportTypes → [{ type, label (user's language), custom }]. Pure. */
export function reportTypesShape(d) {
  return (Array.isArray(d) ? d : []).flatMap((c) => c?.reportTypes || []).map((t) => ({ type: t.type, label: t.label, custom: !!t.isCustomReportType })).filter((t) => t.type && t.label);
}

const reportCache = new Map();
const dashboardCache = new Map();
const typesCache = new Map();
const typeMasterCache = new Map();

export function loadReport(session, reportId, { refresh = false } = {}) {
  if (!ID.test(reportId || '')) return Promise.resolve(null);
  return cached(reportCache, `${session.host}|${reportId}`, refresh, () => sfFetch(session, `/services/data/${API_VERSION}/analytics/reports/${reportId}/describe`).then(reportShape));
}

export function loadDashboard(session, dashboardId, { refresh = false } = {}) {
  if (!ID.test(dashboardId || '')) return Promise.resolve(null);
  return cached(dashboardCache, `${session.host}|${dashboardId}`, refresh, () => sfFetch(session, `/services/data/${API_VERSION}/analytics/dashboards/${dashboardId}/describe`).then(dashboardShape));
}

/** The report types the user can pick, labelled in `language` (the cache keeps one list per language). */
export function loadReportTypes(session, language, { refresh = false } = {}) {
  return cached(typesCache, `${session.host}|${language || ''}`, refresh, () => sfFetch(session, `/services/data/${API_VERSION}/analytics/reportTypes`).then(reportTypesShape));
}

const folderCache = new Map();

/**
 * A report or dashboard folder: { id, name, custom }. A folder made in the org (by an admin, or by a Salesforce feature
 * such as Einstein Bot Reports) has a DeveloperName; the folders every org has (Public Reports, a user's private
 * folder) have none and no Name (dev org). null when it is not readable.
 */
export function loadFolder(session, folderId, { refresh = false } = {}) {
  if (!ID.test(folderId || '')) return Promise.resolve(null);
  return cached(folderCache, `${session.host}|${folderId}`, refresh, () =>
    queryAll(session, `SELECT Id, Name, DeveloperName, NamespacePrefix FROM Folder WHERE Id = '${folderId}'`).then((rows) =>
      rows[0] ? { id: rows[0].Id, name: rows[0].Name || null, custom: !!rows[0].DeveloperName, namespace: rows[0].NamespacePrefix || null } : null
    )
  );
}

/** Master label of a custom report type (readMetadata ReportType; "Name__c" → "Name"), or null. */
export function loadReportTypeMaster(session, type, { refresh = false } = {}) {
  const name = String(type || '').replace(/__c$/, '');
  if (!API_NAME.test(name)) return Promise.resolve(null);
  return cached(typeMasterCache, `${session.host}|${name}`, refresh, () =>
    soapCall(session, 'metadata', '', `<s:readMetadata><s:type>ReportType</s:type><s:fullNames>${escapeXml(name)}</s:fullNames></s:readMetadata>`).then((xml) => xmlValue(dropBlocks(xml, ['sections', 'join']), 'label') || null)
  );
}
