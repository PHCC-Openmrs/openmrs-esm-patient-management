import React from 'react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { type Session, userHasAccess, useSession } from '@openmrs/esm-framework';
import Root from './root.component';

const mockUseSession = vi.mocked(useSession);
const mockUserHasAccess = vi.mocked(userHasAccess);

vi.mock('./patient-registration/patient-registration.component', () => ({
  PatientRegistration: () => <div>Registration form</div>,
}));

vi.mock('./offline.resources', () => ({
  fetchAddressTemplate: vi.fn(),
  fetchAllRelationshipTypes: vi.fn(),
  fetchPatientIdentifierTypesWithSources: vi.fn(),
}));

function loginWithPrivileges(...privileges: Array<string>) {
  mockUseSession.mockReturnValue({
    authenticated: true,
    sessionId: 'session-id',
    user: { privileges: privileges.map((display) => ({ display })), roles: [] },
  } as unknown as Session);
}

function openPage(path: string) {
  window.history.pushState({}, '', `/openmrs/spa/${path}`);
  render(<Root />);
}

describe('Registration pages opened by URL', () => {
  beforeEach(() => {
    mockUserHasAccess.mockImplementation((privilege, user) => user.privileges.some((p) => p.display === privilege));
  });

  it('shows the registration form to a user who can add patients', () => {
    loginWithPrivileges('Add Patients');
    openPage('patient-registration');

    expect(screen.getByText('Registration form')).toBeInTheDocument();
  });

  it('blocks the registration form for a user who cannot add patients', () => {
    loginWithPrivileges('Edit Patients');
    openPage('patient-registration');

    expect(screen.queryByText('Registration form')).not.toBeInTheDocument();
    expect(screen.getByText("You don't have access to this page")).toBeInTheDocument();
  });

  it('shows the edit form to a user who can edit patients', () => {
    loginWithPrivileges('Edit Patients');
    openPage('patient/1234-abcd/edit');

    expect(screen.getByText('Registration form')).toBeInTheDocument();
  });

  it('blocks the edit form for a user who can neither add nor edit patients', () => {
    loginWithPrivileges('View Patients');
    openPage('patient/1234-abcd/edit');

    expect(screen.queryByText('Registration form')).not.toBeInTheDocument();
    expect(screen.getByText("You don't have access to this page")).toBeInTheDocument();
  });
});
