export const PARTNER_COLUMNS = "id,image_url,caption,is_featured,is_active,display_order,created_by,created_at,updated_at"

export interface Partner {
  id: string
  image_url: string
  caption: string
  is_featured: boolean
  is_active: boolean
  display_order: number
  created_by: string | null
  created_at: string
  updated_at: string
}
