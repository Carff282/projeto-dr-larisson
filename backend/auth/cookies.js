'use strict';

// Com HTTPS o prefixo __Host- prende o cookie ao host exato.
function cookieNames(secureCookies) {
  const prefix = secureCookies ? '__Host-' : '';
  return {
    patientSession: `${prefix}paciente_session`,
    patientCsrf: `${prefix}paciente_csrf`,
    clinicSession: `${prefix}clinic_session`,
    clinicCsrf: `${prefix}clinic_csrf`
  };
}

module.exports = { cookieNames };
