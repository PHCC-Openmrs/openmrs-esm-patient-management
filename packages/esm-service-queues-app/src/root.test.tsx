import React from 'react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { type Session, userHasAccess, useSession } from '@openmrs/esm-framework';
import Root, { QUEUE_ADMIN_PRIVILEGE, QUEUE_SCREEN_PRIVILEGE } from './root.component';

function loginWithPrivileges(...privileges: Array<string>) {
  vi.mocked(useSession).mockReturnValue({
    authenticated: true,
    sessionId: 'session-id',
    user: { privileges: privileges.map((display) => ({ display })), roles: [] },
  } as unknown as Session);
}

vi.mock('./home.component', () => ({
  __esModule: true,
  default: vi.fn(() => <div data-testid="home-component">Home Component</div>),
}));

vi.mock('./queue-screen/queue-screen.component', () => ({
  __esModule: true,
  default: vi.fn(() => <div data-testid="queue-screen-component">Queue Screen Component</div>),
}));

vi.mock('./views/queue-table-by-status-view.component', () => ({
  __esModule: true,
  default: vi.fn(({ queueUuid }) => (
    <div data-testid="queue-table-by-status-component">Queue Table By Status: {queueUuid}</div>
  )),
}));

vi.mock('./admin/admin-page/admin-page.component', () => ({
  __esModule: true,
  default: vi.fn(() => <div data-testid="admin-page-component">Admin Page Component</div>),
}));

describe('Root Component', () => {
  beforeEach(() => {
    window.getOpenmrsSpaBase = vi.fn().mockReturnValue('/openmrs/spa/');
    vi.mocked(userHasAccess).mockImplementation((privilege, user) =>
      user.privileges.some((p) => p.display === privilege),
    );
    loginWithPrivileges(QUEUE_ADMIN_PRIVILEGE, QUEUE_SCREEN_PRIVILEGE);
  });

  it('renders Home component for "/" route', () => {
    window.history.pushState({}, 'Home', '/openmrs/spa/home/service-queues/');
    render(<Root />);
    expect(screen.getByTestId('home-component')).toBeInTheDocument();
  });

  it('renders QueueTableByStatusView component for "/queue-table-by-status/:queueUuid" route', () => {
    window.history.pushState(
      {},
      'Queue Table By Status',
      '/openmrs/spa/home/service-queues/queue-table-by-status/queue-123',
    );
    render(<Root />);
    expect(screen.getByTestId('queue-table-by-status-component')).toBeInTheDocument();
    expect(screen.getByText(/Queue Table By Status: queue-123/)).toBeInTheDocument();
  });

  it('renders QueueScreen component for "/screen" route', () => {
    window.history.pushState({}, 'Queue Screen', '/openmrs/spa/home/service-queues/screen');
    render(<Root />);
    expect(screen.getByTestId('queue-screen-component')).toBeInTheDocument();
  });

  it('renders AdminPage component for "/admin" route', () => {
    window.history.pushState({}, 'Admin Page', '/openmrs/spa/home/service-queues/admin');
    render(<Root />);
    expect(screen.getByTestId('admin-page-component')).toBeInTheDocument();
  });

  it('blocks the queue screen for a user without the queue screen privilege', () => {
    loginWithPrivileges(QUEUE_ADMIN_PRIVILEGE);
    window.history.pushState({}, 'Queue Screen', '/openmrs/spa/home/service-queues/screen');
    render(<Root />);
    expect(screen.queryByTestId('queue-screen-component')).not.toBeInTheDocument();
    expect(screen.getByText("You don't have access to this page")).toBeInTheDocument();
  });

  it('blocks the admin page for a user without the queue admin privilege', () => {
    loginWithPrivileges(QUEUE_SCREEN_PRIVILEGE);
    window.history.pushState({}, 'Admin Page', '/openmrs/spa/home/service-queues/admin');
    render(<Root />);
    expect(screen.queryByTestId('admin-page-component')).not.toBeInTheDocument();
    expect(screen.getByText("You don't have access to this page")).toBeInTheDocument();
  });

  it('uses correct basename from getOpenmrsSpaBase', () => {
    window.history.pushState({}, 'Home', '/openmrs/spa/home/service-queues/');
    render(<Root />);
    expect(window.getOpenmrsSpaBase).toHaveBeenCalled();
  });
});
