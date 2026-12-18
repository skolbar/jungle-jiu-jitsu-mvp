"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Image as ImageIcon } from "lucide-react"
import { DashboardLayout } from "@/components/dashboard-layout"
import { Button } from "@/components/ui/button"
import type { Partner } from "@/lib/domain/partners"

export default function StudentPartnersPage() {
  const [slides, setSlides] = useState<Partner[]>([])
  const [index, setIndex] = useState(0)
  const rail = useRef<HTMLDivElement>(null)
  const [failed,setFailed]=useState(false)
  const [loading,setLoading]=useState(true)
  const [revision,retry]=useState(0)
  const [broken,setBroken]=useState<string[]>([])
  useEffect(()=>{
    let active=true
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),20000)
    fetch("/api/partners",{signal:controller.signal,cache:"no-store"}).then(async response=>{
      if(!response.ok) throw new Error()
      const rows:Partner[]=await response.json()
      if(active) {setSlides(rows);setIndex(0);setBroken([]);setFailed(false)}
    }).catch(()=>{if(active)setFailed(true)}).finally(()=>{clearTimeout(timer);if(active)setLoading(false)})
    return ()=>{active=false;clearTimeout(timer);controller.abort()}
  },[revision])
  function move(next: number) { if (!slides.length) return; const target = (next + slides.length) % slides.length; rail.current?.children[target]?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" }); setIndex(target) }
  return <DashboardLayout><main className="mx-auto max-w-4xl space-y-7 p-4 sm:p-6"><header><p className="text-sm font-semibold text-primary">COMUNIDADE JUNGLE</p><h1 className="mt-2 text-3xl font-bold">Parceiros Jungle</h1><p className="mt-2 text-muted-foreground">Benefícios e novidades de quem treina com a gente.</p></header>{loading?<p>Carregando parceiros…</p>:failed?<Button onClick={()=>{setLoading(true);retry(i=>i+1)}}>Falha na consulta. Tentar novamente</Button>:slides.length ? <section className="space-y-5"><div ref={rail} className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-2 [scrollbar-width:none]">{slides.map((slide) => <article key={slide.id} className="w-full shrink-0 snap-center">{broken.includes(slide.id)?<Button onClick={()=>setBroken(list=>list.filter(id=>id!==slide.id))}>Imagem indisponível. Tentar novamente</Button>:<img onError={()=>setBroken(list=>[...list,slide.id])} src={slide.image_url} alt={slide.caption || "Parceiro Jungle"} className="mx-auto aspect-[4/5] w-full max-w-md rounded-lg bg-muted object-contain" />}{slide.caption && <p className="mt-4 text-center text-sm text-muted-foreground">{slide.caption}</p>}</article>)}</div><div className="flex items-center justify-center gap-4"><Button size="icon" variant="outline" onClick={() => move(index - 1)} aria-label="Imagem anterior"><ChevronLeft /></Button><div className="flex flex-wrap justify-center gap-2">{slides.map((slide, itemIndex) => <button key={slide.id} onClick={() => move(itemIndex)} aria-label={`Ir para imagem ${itemIndex + 1}`} className={`h-2.5 w-2.5 rounded-full ${itemIndex === index ? "bg-primary" : "bg-muted-foreground/30"}`} />)}</div><Button size="icon" variant="outline" onClick={() => move(index + 1)} aria-label="Próxima imagem"><ChevronRight /></Button></div></section> : <div className="flex min-h-72 flex-col items-center justify-center border border-dashed text-center"><ImageIcon className="h-10 w-10 text-primary" /><h2 className="mt-4 font-semibold">Novidades em breve</h2><p className="mt-1 text-sm text-muted-foreground">A vitrine dos parceiros está sendo preparada.</p></div>}</main></DashboardLayout>
}
