-- READ-ONLY. styrigx-account (prod). SELECT only. No secrets / public keys selected.
-- Cutoff = 5abe79e commit time 2026-11-30 04:35:18 +08:00 = 1795984518000 ms (conservative; v6 cutover itself was earlier, ~2026-11-11).
SELECT substr(p.credential_id, 1, 8)                    AS cid_prefix,
       p.uid, u.name                                     AS user,
       (p.legacy_handle <> '')                           AS migrated,
       json_extract(p.record, '$.createdAt')             AS created_ms,
       json_extract(p.record, '$.lastUsedAt')            AS last_used_ms,
       json_extract(p.record, '$.provider')              AS provider,
       json_extract(p.record, '$.aaguid')                AS aaguid,
       CASE WHEN COALESCE(json_extract(p.record, '$.lastUsedAt'), 0) > 1795984518000 THEN 'yes' ELSE 'no' END AS proven_discoverable
FROM account_user_passkey p
LEFT JOIN account_users u ON u.uid = p.uid
ORDER BY p.uid, created_ms;
