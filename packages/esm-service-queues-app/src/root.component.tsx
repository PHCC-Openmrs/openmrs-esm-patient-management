import React from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Route, Routes, useParams } from 'react-router-dom';
import { Tile } from '@carbon/react';
import { ConfigurableLink, userHasAccess, useSession } from '@openmrs/esm-framework';
import Home from './home.component';
import QueueScreen from './queue-screen/queue-screen.component';
import QueueTableByStatusView from './views/queue-table-by-status-view.component';
import AdminPage from './admin/admin-page/admin-page.component';

// These pages are reachable by typing their URL, so they must check the same
// privileges that decide whether their links are shown.
export const QUEUE_ADMIN_PRIVILEGE = 'App: systemAdministration.serviceQueuesAdmin';
export const QUEUE_SCREEN_PRIVILEGE = 'App: serviceQueues.dashboard';

const Root: React.FC = () => {
  const serviceQueuesBasename = window.getOpenmrsSpaBase() + 'home/service-queues';

  return (
    <main>
      <BrowserRouter basename={serviceQueuesBasename}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route
            path="/admin"
            element={
              <RequirePrivilege privilege={QUEUE_ADMIN_PRIVILEGE}>
                <AdminPage />
              </RequirePrivilege>
            }
          />
          <Route path="/queue-table-by-status/:queueUuid" element={<QueueTableByStatusViewWrapper />} />
          <Route
            path="/screen"
            element={
              <RequirePrivilege privilege={QUEUE_SCREEN_PRIVILEGE}>
                <QueueScreen />
              </RequirePrivilege>
            }
          />
        </Routes>
      </BrowserRouter>
    </main>
  );
};

function QueueTableByStatusViewWrapper() {
  const { queueUuid } = useParams();
  return <QueueTableByStatusView queueUuid={queueUuid} />;
}

function RequirePrivilege({ privilege, children }: { privilege: string; children: React.ReactNode }) {
  const { t } = useTranslation();
  const session = useSession();

  if (userHasAccess(privilege, session?.user)) {
    return <>{children}</>;
  }

  return (
    <Tile style={{ margin: '2rem' }}>
      <h2 style={{ marginBottom: '1rem' }}>{t('noAccessTitle', "You don't have access to this page")}</h2>
      <p>{t('noQueuePageAccessMessage', 'Your role is not allowed to open this page.')}</p>
      <ConfigurableLink to="${openmrsSpaBase}/home">{t('goToHome', 'Go to home page')}</ConfigurableLink>
    </Tile>
  );
}

export default Root;
