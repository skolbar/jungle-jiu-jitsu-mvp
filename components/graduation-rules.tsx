import { Award } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { CLASSES_PER_GRADE } from "@/lib/domain/graduation"

export function GraduationRules() {
  return (
    <Card className="border-border bg-muted">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Award className="h-5 w-5 text-primary" />
          Regras de Graduação
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-sm text-foreground">
          <strong>Faixa Branca:</strong> {CLASSES_PER_GRADE.white} aulas por grau
        </p>
        <p className="text-sm text-foreground">
          <strong>Faixa Azul:</strong> {CLASSES_PER_GRADE.blue} aulas por grau
        </p>
        <p className="text-sm text-foreground">
          <strong>Faixa Roxa:</strong> {CLASSES_PER_GRADE.purple} aulas por grau
        </p>
        <p className="text-sm text-foreground">
          <strong>Faixa Marrom:</strong> {CLASSES_PER_GRADE.brown} aulas por grau
        </p>
        <p className="text-sm text-muted-foreground">
          <strong>Faixa Preta:</strong> Progressão manual pelo professor
        </p>
        <p className="text-sm">Após o 4º grau, complete mais um ciclo para trocar de faixa. A troca de grau mantém as aulas excedentes. A troca de faixa zera o ciclo.</p>
        <div className="mt-4 space-y-1 border-t pt-4 text-sm">
          <p className="font-semibold">Tempo mínimo para trocar de faixa</p>
          <p><strong>Branca para azul:</strong> 1 ano e 6 meses na branca.</p>
          <p><strong>Azul para roxa:</strong> 2 anos na azul.</p>
          <p className="text-muted-foreground">Esses prazos não se aplicam à troca de grau.</p>
          <p>Da branca à marrom, 45 dias sem treino descontam metade das aulas do ciclo, arredondando o desconto para cima. Aos 60 dias, o ciclo é zerado. O total não muda. A contagem depende de presença registrada, ativação da regra e relatórios confirmados.</p>
        </div>
      </CardContent>
    </Card>
  )
}
