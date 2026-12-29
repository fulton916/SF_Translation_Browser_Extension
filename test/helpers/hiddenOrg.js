// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or distribute this software without written permission.

// A fake org that hides an object (issue #139): REST refuses the query, describeMetadata says what the org has.
export const refusal = (message) => ({ ok: false, status: 400, text: async () => JSON.stringify([{ message, errorCode: 'INVALID_TYPE' }]) });

export const typeList = (types) => ({ ok: true, status: 200, text: async () => types.map((t) => `<metadataObjects><xmlName>${t}</xmlName></metadataObjects>`).join('') });

/** The answer to "does this user have Modify All Data?". */
export const permissions = (modifyAll) => ({ ok: true, json: async () => ({ done: true, records: [{ PermissionsModifyAllData: modifyAll }] }) });

/** An org that refuses every query with `message`; describeMetadata lists `types`. `modifyAll`: the user has Modify All Data. */
export const hiddenOrg = (message, types = ['CustomObject'], { modifyAll = true } = {}) => async (url) =>
  String(url).includes('/Soap/m/') ? typeList(types) : String(url).includes('UserPermissionAccess') ? permissions(modifyAll) : refusal(message);
