export interface Member {
  code: string;
  name: string;
  change: number | null;
  turnover: number | null;
}

export interface IndustryDetail {
  date: string;
  timestamp: number;
  verified: boolean;
  members: Member[];
  up: number;
  total: number;
  median: number | null;
  concentration: number | null;
  marketShare: number | null;
}
