import type { ReactNode } from 'react';
import { DashboardProvider } from './dashboard-store';
import { LocalDeviceProvider } from './local-device-store';
import { SmbProvider } from './smb-store';
import { TerminalProvider } from './terminal-store';
import { SettingsProvider } from './settings-store';

export function AppStateProvider({ children }: { children: ReactNode }) {
  return (
    <DashboardProvider>
      <LocalDeviceProvider>
        <SmbProvider>
          <TerminalProvider>
            <SettingsProvider>
              {children}
            </SettingsProvider>
          </TerminalProvider>
        </SmbProvider>
      </LocalDeviceProvider>
    </DashboardProvider>
  );
}
