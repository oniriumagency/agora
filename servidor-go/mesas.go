package main

import "log"

// Mini salas («mesas») dentro de una reunión, sin cambiar de enlace. Quien está en una mesa solo
// recibe el audio, el vídeo y las pantallas de quienes están en la misma; el chat sigue siendo de
// toda la reunión. El anfitrión crea, renombra y borra mesas y mueve a cualquiera; los demás
// pueden cambiarse solos mientras el anfitrión no las cierre.

const maximoMesas = 20

func (s *Sala) buscarMesa(id string) int {
	for i, m := range s.mesas {
		if m.ID == id {
			return i
		}
	}
	return -1
}

// avisoMesas: lista de mesas para BIENVENIDA y MESAS. Se llama con s.mu tomado.
func (s *Sala) avisoMesas() M {
	return M{"tipo": "MESAS", "mesas": append([]Mesa{}, s.mesas...), "libre": !s.mesasCerradas}
}

func (s *Servidor) gestionarMesa(p *Participante, m *MensajeEntrante) {
	sala := p.sala
	sala.mu.Lock()
	esAnfitrion := sala.anfitrion == p.id
	sala.mu.Unlock()
	if m.Accion != "unirse" && !esAnfitrion {
		errorA(p, "NO_ANFITRION", "Solo el anfitrión puede organizar las salas.")
		return
	}
	switch m.Accion {
	case "crear":
		if !cifradoValido(m.Nombre, largoMaximoNombre) {
			errorA(p, "MENSAJE_INVALIDO", "Nombre de sala no válido.")
			return
		}
		sala.mu.Lock()
		if len(sala.mesas) >= maximoMesas {
			sala.mu.Unlock()
			errorA(p, "LIMITE_MESAS", "No caben más salas en esta reunión.")
			return
		}
		sala.mesas = append(sala.mesas, Mesa{ID: nuevoID()[:12], Nombre: m.Nombre})
		aviso := sala.avisoMesas()
		sala.mu.Unlock()
		sala.difundir(aviso, "")
	case "renombrar":
		if !cifradoValido(m.Nombre, largoMaximoNombre) {
			errorA(p, "MENSAJE_INVALIDO", "Nombre de sala no válido.")
			return
		}
		sala.mu.Lock()
		i := sala.buscarMesa(m.ID)
		if i >= 0 {
			sala.mesas[i].Nombre = m.Nombre
		}
		aviso := sala.avisoMesas()
		sala.mu.Unlock()
		if i >= 0 {
			sala.difundir(aviso, "")
		}
	case "borrar":
		// Quien estaba en ella vuelve a la sala principal
		sala.mu.Lock()
		i := sala.buscarMesa(m.ID)
		if i < 0 {
			sala.mu.Unlock()
			return
		}
		sala.mesas = append(sala.mesas[:i:i], sala.mesas[i+1:]...)
		var movidos []*Participante
		for _, q := range sala.miembros {
			if q.datos.Mesa == m.ID {
				q.datos.Mesa = ""
				movidos = append(movidos, q)
			}
		}
		aviso := sala.avisoMesas()
		sala.mu.Unlock()
		sala.difundir(aviso, "")
		for _, q := range movidos {
			sala.difundir(M{"tipo": "MESA", "id": q.id, "mesa": "", "por": p.datos.Nombre}, "")
		}
		if len(movidos) > 0 {
			sala.actualizarResto("")
		}
	case "libre":
		if m.Libre == nil {
			return
		}
		sala.mu.Lock()
		sala.mesasCerradas = !*m.Libre
		aviso := sala.avisoMesas()
		sala.mu.Unlock()
		sala.difundir(aviso, "")
	case "mover", "unirse":
		objetivo := m.ID
		if m.Accion == "unirse" {
			objetivo = p.id
		}
		s.moverAMesa(p, objetivo, m.Mesa, esAnfitrion)
	default:
		errorA(p, "MENSAJE_INVALIDO", "Acción de sala desconocida.")
	}
}

// moverAMesa cambia a alguien de mesa y le reparte de nuevo lo que ve y oye a todos.
func (s *Servidor) moverAMesa(p *Participante, objetivo string, destino *string, esAnfitrion bool) {
	if destino == nil {
		return
	}
	sala := p.sala
	sala.mu.Lock()
	q := sala.miembros[objetivo]
	existe := *destino == "" || sala.buscarMesa(*destino) >= 0
	if !esAnfitrion && sala.mesasCerradas {
		sala.mu.Unlock()
		errorA(p, "MESAS_CERRADAS", "El anfitrión decide quién va a cada sala.")
		return
	}
	if q == nil || !existe || q.datos.Mesa == *destino {
		sala.mu.Unlock()
		return
	}
	q.datos.Mesa = *destino
	sala.mu.Unlock()
	sala.difundir(M{"tipo": "MESA", "id": q.id, "mesa": *destino, "por": p.datos.Nombre}, "")
	sala.actualizarResto("")
	quien := "solo"
	if q != p {
		quien = "por " + p.id[:6]
	}
	log.Printf("[Sala %s] %s cambió de mesa (%s)", sala.codigo, q.id[:6], quien)
}
