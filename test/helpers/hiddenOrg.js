// Copyright (c) 2026 Sean R Fulton. All rights reserved. No permission is granted to use, copy, modify, or distribute this software without written permission.

// A fake org that hides an object (issue #139): REST refuses the query, describeMetadata says what the org has.
export const refusal = (message) => ({ ok: false, status: 400, text: async () => JSON.stringify([{ message, errorCode: 'INVALID_TYPE' }]) });

export const typeList = (types) => ({ ok: true, status: 200, text: async () => types.map((t) => `<metadataObjects><xmlName>${t}</xmlName></metadataObjects>`).join('') });

/** An org that refuses every query with `message`; describeMetadata lists `types`. */
export const hiddenOrg = (message, types = ['CustomObject']) => async (url) => (String(url).includes('/Soap/m/') ? typeList(types) : refusal(message));
