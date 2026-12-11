'use strict';

// A frame (a viewer account) can be limited to some of the photos: chosen Jottacloud folders (top level) and/or the
// photos added from phones. null means everything. This is a selection, not a security boundary.
function normalizeAlbum(input) {
  if (input == null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) return null;
  const folders = Array.isArray(input.folders) ? input.folders.filter((f) => typeof f === 'string' && f.length > 0 && f.length <= 200).slice(0, 200) : [];
  return { folders: [...new Set(folders)], uploads: !!input.uploads };
}

const topFolder = (p) => p.folder.split('/')[0] || '/';

function inAlbum(album, p) {
  if (!album) return true;
  return p.source === 'upload' ? album.uploads : album.folders.includes(topFolder(p));
}

module.exports = { normalizeAlbum, inAlbum, topFolder };
