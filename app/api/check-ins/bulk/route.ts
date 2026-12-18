import { decideCheckIns } from "@/lib/api/check-in-decision"

export function PATCH(request: Request) {
  return decideCheckIns(request, true)
}
