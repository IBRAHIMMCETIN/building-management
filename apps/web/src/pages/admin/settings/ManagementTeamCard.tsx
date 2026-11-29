import { UserPlus } from 'lucide-react';
import { useState } from 'react';
import { Button, Card, CardTitle } from '@/components/ui';
import { useFeature } from '@/context/SiteFeaturesContext';
import { useTeamPermissions } from '@/hooks/useTeam';
import type { StaffRole } from '@/lib/api/apartmentRoles';
import { InviteDialog } from '../team/TeamPage';

/** Ekip modulu kapaliyken de davet edilebilen yonetim rolleri. */
export const MANAGEMENT_INVITE_ROLES: readonly StaffRole[] = ['apartment_manager', 'management_company', 'observer'];

/**
 * Adim 4b: `modules.staff` (Ekip ekrani) kapaliyken ikinci yonetici, yonetim firmasi veya denetci
 * daveti buradan yapilir. Ekip modulu aciksa kart cizilmez (davet Ekip ekranindadir).
 */
export function ManagementTeamCard() {
  const staffOn = useFeature('modules.staff');
  const { canWrite } = useTeamPermissions();
  const [open, setOpen] = useState(false);
  if (staffOn || !canWrite) return null;
  return (
    <Card className="flex flex-col items-start gap-3">
      <div>
        <CardTitle className="flex items-center gap-2">
          <UserPlus className="size-5 text-muted" aria-hidden="true" />
          Yönetim ekibi
        </CardTitle>
        <p className="text-small text-muted">İkinci bir yönetici, yönetim firması veya denetçi davet edin.</p>
      </div>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <UserPlus className="size-4" aria-hidden="true" />
        Yönetici / denetçi davet et
      </Button>
      <InviteDialog open={open} onClose={() => setOpen(false)} onlyRoles={MANAGEMENT_INVITE_ROLES} title="Yönetim ekibine davet et" />
    </Card>
  );
}
