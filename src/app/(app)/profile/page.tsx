import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";

export default function Page() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title="Account" description="Your profile and session." />
      <Card className="max-w-2xl gap-3">
        <CardHeader className="flex flex-row items-center gap-4 space-y-0">
          <Avatar className="size-14">
            <AvatarFallback className="text-lg">DO</AvatarFallback>
          </Avatar>
          <div>
            <CardTitle className="text-lg">Demo Owner</CardTitle>
            <CardDescription>owner@example.com</CardDescription>
          </div>
          <Badge variant="success" className="ml-auto">
            Owner
          </Badge>
        </CardHeader>
        <Separator />
        <CardContent className="grid gap-3 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Signed in as</span>
            <span>owner@example.com</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Two-factor</span>
            <span>Off</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Member since</span>
            <span>Nov 19, 2026</span>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
