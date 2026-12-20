/** Stable IDs for the OpenStreetMap data and independently sourced listings. */
export const DIRECTORY_PLACE_ID = /^(?:osm-(?:node|way|relation)-\d+|local-[a-z0-9]+(?:-[a-z0-9]+)*)$/;

export const supportsCustomerTools = (id: string) => DIRECTORY_PLACE_ID.test(id) || /^demo-[a-z0-9-]+$/.test(id);
