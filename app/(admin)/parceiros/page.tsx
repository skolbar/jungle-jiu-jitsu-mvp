"use client"

import { type ChangeEvent, type FormEvent, useEffect, useState } from "react"
import { ImagePlus, Pencil, Plus, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { DashboardLayout } from "@/components/dashboard-layout"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useAuth } from "@/lib/auth-context"
import type { Partner } from "@/lib/domain/partners"
import { createClient } from "@/lib/supabase/client"

type SlideForm = Pick<Partner, "image_url" | "caption" | "is_active" | "is_featured" | "display_order">
const emptyForm = (): SlideForm => ({ image_url: "", caption: "", is_active: true, is_featured: false, display_order: 0 })
const PARTNER_IMAGE_RATIO = 4 / 5

async function validatePartnerImage(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Envie uma imagem PNG, JPEG ou WebP.')
  }

  const dimensions = await new Promise<{ width: number; height: number }>((resolve, reject) => {
    const image = new Image()
    const objectUrl = URL.createObjectURL(file)

    image.onload = () => {
      URL.revokeObjectURL(objectUrl)
      resolve({ width: image.naturalWidth, height: image.naturalHeight })
    }
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('Não foi possível ler esta imagem.'))
    }
    image.src = objectUrl
  })

  if (Math.abs(dimensions.width / dimensions.height - PARTNER_IMAGE_RATIO) > 0.01) {
    throw new Error('Use uma imagem vertical 1080 x 1350 px (proporção 4:5).')
  }
}

export default function ParceirosPage() {
  const { user, isLoading } = useAuth()
  const [slides, setSlides] = useState<Partner[]>([])
  const [form, setForm] = useState<SlideForm>(emptyForm)
  const [editing, setEditing] = useState<Partner | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  async function load() {
    try {
      const response = await fetch("/api/partners")
      if (!response.ok) throw new Error()
      setSlides(await response.json())
    } catch { toast.error("Não foi possível carregar os slides.") } finally { setLoading(false) }
  }
  useEffect(() => { if (user?.role === "admin") void load() }, [user])
  if (isLoading || !user || loading) return null

  function start(slide?: Partner) {
    setEditing(slide ?? null)
    setForm(slide ? { image_url: slide.image_url, caption: slide.caption, is_active: slide.is_active, is_featured: slide.is_featured, display_order: slide.display_order } : emptyForm())
    setFile(null); setOpen(true)
  }
  async function uploadImage(selected: File) {
    const ext = selected.name.split(".").pop() || "jpg"
    const path = `slides/${crypto.randomUUID()}.${ext}`
    const client = createClient()
    const { error } = await client.storage.from("partner-media").upload(path, selected, { contentType: selected.type })
    if (error) throw error
    return client.storage.from("partner-media").getPublicUrl(path).data.publicUrl
  }
  async function save(event: FormEvent) {
    event.preventDefault(); setSaving(true)
    try {
      if (file) await validatePartnerImage(file)
      const image_url = file ? await uploadImage(file) : form.image_url
      const response = await fetch(editing ? `/api/partners/${editing.id}` : "/api/partners", { method: editing ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, image_url }) })
      const body = await response.json(); if (!response.ok) throw new Error(body.error)
      setOpen(false); toast.success("Slide salvo."); await load()
    } catch (error) { toast.error(error instanceof Error ? error.message : "Não foi possível salvar o slide.") } finally { setSaving(false) }
  }
  async function remove(slide: Partner) {
    if (!confirm("Excluir este slide?")) return
    const response = await fetch(`/api/partners/${slide.id}`, { method: "DELETE" })
    if (!response.ok) return toast.error("Não foi possível excluir o slide.")
    setSlides((items) => items.filter((item) => item.id !== slide.id)); toast.success("Slide excluído.")
  }

  return <DashboardLayout><div className="space-y-6 p-4 sm:p-6"><div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between"><div><h1 className="text-3xl font-bold">Parceiros Jungle</h1><p className="mt-1 text-muted-foreground">Imagens verticais para o carrossel da comunidade.</p></div><Button onClick={() => start()}><Plus className="mr-2 h-4 w-4" />Adicionar imagem</Button></div><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{slides.map((slide) => <Card key={slide.id} className="overflow-hidden"><img src={slide.image_url} alt="" className="aspect-[4/5] w-full bg-muted object-contain" /><CardContent className="space-y-3 p-4"><p className="line-clamp-2 text-sm text-muted-foreground">{slide.caption || "Sem texto."}</p><div className="flex items-center justify-between text-xs"><span className={slide.is_active ? "font-medium text-emerald-600" : "text-muted-foreground"}>{slide.is_active ? "Ativo" : "Inativo"}</span><span>Ordem {slide.display_order}</span></div><div className="flex gap-2"><Button variant="outline" className="flex-1" onClick={() => start(slide)}><Pencil className="mr-2 h-4 w-4" />Editar</Button><Button variant="outline" size="icon" onClick={() => remove(slide)} aria-label="Excluir slide"><Trash2 className="h-4 w-4 text-destructive" /></Button></div></CardContent></Card>)}</div>{slides.length === 0 && <Card><CardContent className="flex min-h-64 flex-col items-center justify-center gap-3 text-center"><ImagePlus className="h-10 w-10 text-primary" /><p className="text-muted-foreground">Adicione a primeira imagem do carrossel.</p><Button onClick={() => start()}>Adicionar imagem</Button></CardContent></Card>}<Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogHeader><DialogTitle>{editing ? "Editar slide" : "Novo slide"}</DialogTitle><DialogDescription>Use imagens verticais de 1080 x 1350 px (4:5). A legenda é opcional e breve.</DialogDescription></DialogHeader><form onSubmit={save} className="space-y-5"><div className="space-y-2"><Label htmlFor="image">Imagem *</Label><Input id="image" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event: ChangeEvent<HTMLInputElement>) => setFile(event.target.files?.[0] ?? null)} required={!editing} /><p className="text-xs text-muted-foreground">Formato recomendado: 1080 x 1350 px, vertical (4:5).</p>{form.image_url && !file && <img src={form.image_url} alt="" className="aspect-[4/5] w-full rounded-md bg-muted object-contain" />}</div><div className="space-y-2"><Label htmlFor="caption">Texto breve</Label><Textarea id="caption" value={form.caption} onChange={(event) => setForm((value) => ({ ...value, caption: event.target.value }))} maxLength={280} rows={3} /></div><div className="space-y-2"><Label htmlFor="order">Ordem</Label><Input id="order" type="number" min="0" value={form.display_order} onChange={(event) => setForm((value) => ({ ...value, display_order: Number(event.target.value || 0) }))} /></div><label className="flex items-center justify-between"><span className="text-sm font-medium">Exibir no carrossel</span><Switch checked={form.is_active} onCheckedChange={(checked) => setForm((value) => ({ ...value, is_active: checked }))} /></label><div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setOpen(false)}>Cancelar</Button><Button disabled={saving}>{saving ? "Salvando..." : "Salvar slide"}</Button></div></form></DialogContent></Dialog></div></DashboardLayout>
}
