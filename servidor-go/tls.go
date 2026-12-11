package main

import "crypto/tls"

// configTLS prepara el HTTPS local (puerto 8443) con intercambio de claves post-cuántico.
//
// Se pide TLS 1.3 y se prefiere X25519MLKEM768 (híbrido de ML-KEM-768, el estándar FIPS 203, con
// X25519): aunque alguien grabe hoy el tráfico, un ordenador cuántico futuro no podrá descifrarlo.
// X25519 y P-256 quedan solo como respaldo para navegadores que aún no traen ML-KEM; el contenido
// de la reunión va además cifrado de extremo a extremo con AES-256, que no depende de esto.
func configTLS(cert tls.Certificate) *tls.Config {
	return &tls.Config{
		Certificates:     []tls.Certificate{cert},
		MinVersion:       tls.VersionTLS13,
		CurvePreferences: []tls.CurveID{tls.X25519MLKEM768, tls.X25519, tls.CurveP256},
	}
}
