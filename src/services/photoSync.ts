/** Pure helpers that keep user photos intact while syncing with the cloud. */

interface WithPhoto {
  id: string;
  image?: string | null;
}

/** A photo that exists only on this device (never uploaded to Storage). */
export function isLocalPhoto(image: string | null | undefined): image is string {
  return image?.startsWith('data:') ?? false;
}

/**
 * Merge cloud records over local ones. The cloud wins, except that a record
 * whose photo could not be uploaded is stored in the cloud with `image: null`;
 * in that case the photo still held on this device is kept.
 */
export function mergeCloudRecords<T extends WithPhoto>(cloud: T[], local: T[]): T[] {
  const localById = new Map(local.map((r) => [r.id, r]));
  const merged = new Map<string, T>();
  for (const record of cloud) {
    const localImage = localById.get(record.id)?.image;
    merged.set(
      record.id,
      !record.image && isLocalPhoto(localImage) ? { ...record, image: localImage } : record,
    );
  }
  for (const record of local) if (!merged.has(record.id)) merged.set(record.id, record);
  return [...merged.values()];
}

/** Personal copies of default items without a photo fall back to the default photo. */
export function withDefaultPhotos<T extends WithPhoto>(personal: T[], defaults: T[]): T[] {
  const defaultImages = new Map(defaults.map((d) => [d.id, d.image]));
  return personal.map((r) => {
    const image = r.image || defaultImages.get(r.id);
    return image && image !== r.image ? { ...r, image } : r;
  });
}
