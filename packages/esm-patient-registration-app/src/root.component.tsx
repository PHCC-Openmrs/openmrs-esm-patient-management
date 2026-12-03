import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import classNames from 'classnames';
import useSWRImmutable from 'swr/immutable';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Grid, Tile } from '@carbon/react';
import { ConfigurableLink, type Session, useConnectivity, userHasAccess, useSession } from '@openmrs/esm-framework';
import {
  fetchAddressTemplate,
  fetchAllRelationshipTypes,
  fetchPatientIdentifierTypesWithSources,
} from './offline.resources';
import { ResourcesContextProvider } from './resources-context';
import { FormManager } from './patient-registration/form-manager';
import { PatientRegistration } from './patient-registration/patient-registration.component';
import styles from './root.scss';

export default function Root() {
  const isOnline = useConnectivity();
  const currentSession = useSession();
  const { data: addressTemplate } = useSWRImmutable('patientRegistrationAddressTemplate', fetchAddressTemplate);
  const { data: relationshipTypes } = useSWRImmutable(
    'patientRegistrationRelationshipTypes',
    fetchAllRelationshipTypes,
  );
  const { data: identifierTypes } = useSWRImmutable(
    'patientRegistrationPatientIdentifiers',
    fetchPatientIdentifierTypesWithSources,
  );
  const savePatientForm = useMemo(
    () => (isOnline ? FormManager.savePatientFormOnline : FormManager.savePatientFormOffline),
    [isOnline],
  );

  return (
    <main className={classNames('omrs-main-content', styles.root)}>
      <Grid className={styles.grid}>
        <ResourcesContextProvider
          value={{
            addressTemplate,
            relationshipTypes,
            identifierTypes,
            currentSession,
          }}>
          <BrowserRouter basename={window.getOpenmrsSpaBase()}>
            <Routes>
              <Route
                path="patient-registration"
                element={
                  canRegisterPatients(currentSession) ? (
                    <PatientRegistration savePatientForm={savePatientForm} isOffline={!isOnline} />
                  ) : (
                    <NoAccess />
                  )
                }
              />
              <Route
                path="patient/:patientUuid/edit"
                element={
                  canEditPatients(currentSession) ? (
                    <PatientRegistration savePatientForm={savePatientForm} isOffline={!isOnline} />
                  ) : (
                    <NoAccess />
                  )
                }
              />
            </Routes>
          </BrowserRouter>
        </ResourcesContextProvider>
      </Grid>
    </main>
  );
}

// The pages are reachable by typing their URL, so they must check the same
// privileges that decide whether their links are shown.
function canRegisterPatients(session: Session) {
  return userHasAccess('Add Patients', session?.user);
}

function canEditPatients(session: Session) {
  return userHasAccess('Add Patients', session?.user) || userHasAccess('Edit Patients', session?.user);
}

function NoAccess() {
  const { t } = useTranslation();

  return (
    <Tile className={styles.noAccess}>
      <h2 className={styles.noAccessTitle}>{t('noAccessTitle', "You don't have access to this page")}</h2>
      <p>{t('noAccessMessage', 'Your role is not allowed to register or edit patients.')}</p>
      <ConfigurableLink to="${openmrsSpaBase}/home">{t('goToHome', 'Go to home page')}</ConfigurableLink>
    </Tile>
  );
}
