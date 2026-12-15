declare module '@openhistoricalmap/maplibre-gl-dates' {
  export interface DateRange {
    startDecimalYear: number
    startISODate: string
    endDecimalYear: number
    endISODate: string
  }
  export function dateRangeFromDate(date: string | Date): DateRange | undefined
  export function constrainLayerToDateRange(filter: unknown): unknown[]
}
