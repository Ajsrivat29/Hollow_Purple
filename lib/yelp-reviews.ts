export interface YelpReview {
  id: string;
  author: string;
  date: string | null;
  text: string;
  url: string;
}

export type YelpReviewsResponse =
  | { status: "matched"; businessUrl: string; reviews: YelpReview[]; checkedAt: string }
  | { status: "unmatched" | "disabled" | "unavailable" };

export function yelpSearchUrl(name: string, locality: string | null): string {
  const params = new URLSearchParams({ find_desc: name, find_loc: `${locality || "Essex County"}, NJ` });
  return `https://www.yelp.com/search?${params}`;
}
