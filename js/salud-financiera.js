/**
 * BARRA DE SALUD FINANCIERA
 * Controla la visualización y comportamiento de la barra de salud financiera
 */

// Objeto para gestionar la barra de salud financiera
const BarraSaludFinanciera = {
    // Elementos DOM
    barra: null,
    barraContent: null,
    btnExpandir: null,
    
    // Estado
    visible: false,
    expandida: false,
    
    // Inicializar
    init() {
        console.log('[Salud Financiera] Inicializando...');
        
        // Obtener referencias a elementos
        this.barra = document.getElementById('barra-salud-financiera');
        this.barraContent = this.barra ? this.barra.querySelector('.barra-salud-content') : null;
        this.btnExpandir = document.getElementById('btn-expandir-salud');
        
        if (!this.barra) {
            console.warn('[Salud Financiera] Barra no encontrada en el DOM');
            return;
        }
        
        // Configurar eventos
        this.setupEvents();
        
        console.log('[Salud Financiera] Inicialización completa');
    },
    
    // Configurar eventos
    setupEvents() {
        if (this.btnExpandir) {
            this.btnExpandir.addEventListener('click', () => {
                this.toggleExpandir();
            });
        }
    },
    
    // Mostrar la barra
    mostrar(datosCliente, modoCliente = false) {
        if (!this.barra) return;

        // Cancelar un ocultamiento pendiente: si no, su timeout
        // apaga la barra que acabamos de mostrar
        if (this._timerOcultar) {
            clearTimeout(this._timerOcultar);
            this._timerOcultar = null;
        }

        if (modoCliente) {
            this.barra.classList.add('modo-cliente');
        } else {
            this.barra.classList.remove('modo-cliente');
        }

        this.actualizarDatos(datosCliente);

        this.barra.style.display = 'block';
        setTimeout(() => {
            this.barra.classList.add('visible');
        }, 10);

        // La clase del body es lo que separa las dos barras.
        // Sin ella quedan superpuestas.
        document.body.classList.add('salud-financiera-activa');
        setTimeout(acomodarBarraInfo, 50);

        this.visible = true;
    },
    
    // Ocultar la barra
    ocultar() {
        if (!this.barra) return;

        this.barra.classList.remove('visible');
        this._timerOcultar = setTimeout(() => {
            this.barra.style.display = 'none';
            this._timerOcultar = null;
        }, 300);
        
        // Quitar clase del body
        document.body.classList.remove('salud-financiera-activa');
        setTimeout(acomodarBarraInfo, 50);
        
        this.visible = false;
        
        // Si estaba expandida, colapsar
        if (this.expandida) {
            this.toggleExpandir();
        }
    },
    
    // Toggle expandir/colapsar (móvil)
    toggleExpandir() {
        if (!this.barraContent) return;
        
        this.expandida = !this.expandida;
        
        if (this.expandida) {
            this.barraContent.classList.add('expandido');
            const btnTexto = document.getElementById('btn-expandir-texto');
            if (btnTexto) btnTexto.textContent = '▲';
        } else {
            this.barraContent.classList.remove('expandido');
            const btnTexto = document.getElementById('btn-expandir-texto');
            if (btnTexto) btnTexto.textContent = '▼';
        }

        setTimeout(acomodarBarraInfo, 350);
    },
    
    // Actualizar datos en la barra
    actualizarDatos(datos) {
        // Nombre del cliente
        const nombreElem = document.getElementById('cliente-nombre');
        if (nombreElem) {
            nombreElem.textContent = datos.nombre || '---';
        }
        
        // Lista de precios vigente para este cliente
        const listaElem = document.getElementById('cliente-lista');
        if (listaElem) {
            const enVista = window.Precios ? window.Precios.getClienteVista() : null;
            listaElem.textContent = enVista ? enVista.lista : '';
        }


        // PG Prom 3M
        const pgPromElem = document.getElementById('pg-prom');
        if (pgPromElem) {
            pgPromElem.textContent = this.formatearMoneda(datos.pgProm3M || 0);
        }
        
        // Compró este mes
        const comproElem = document.getElementById('compro');
        if (comproElem) {
            comproElem.textContent = this.formatearMoneda(datos.comproMes || 0);
        }
        
        // Saldo Total
        const saldoTotalElem = document.getElementById('saldo-total');
        if (saldoTotalElem) {
            saldoTotalElem.textContent = this.formatearMoneda(datos.saldoTotal || 0);
        }
        
        // Pago este mes
        const pagoMesElem = document.getElementById('pago-mes');
        if (pagoMesElem) {
            pagoMesElem.textContent = this.formatearMoneda(datos.pagoMes || 0);
        }
        
        // ⭐ AGREGAR ESTO ⭐
        // Última operación
        const ultOperacionElem = document.getElementById('ult-operacion');
        if (ultOperacionElem) {
            ultOperacionElem.textContent = datos.ultOperacion || '--/--/----';
        }

        // Cupo (con cálculo y color)
        this.actualizarCupo(datos);
    },
    
    // Actualizar cupo con color según estado
    actualizarCupo(datos) {
        const cupoElem = document.getElementById('cupo-valor');
        if (!cupoElem) return;
        
        // ⭐ Usar cupoMes directamente (ya viene calculado del Excel)
        const cupoDisponible = datos.cupoMes || 0;
        
        // Determinar color
        let colorClass = 'cupo-verde';
        
        if (cupoDisponible < 0) {
            // Está en negativo (usando flexibilidad)
            const pgProm = datos.pgProm3M || 0;
            const porcentajeFlex = Math.abs(cupoDisponible) / pgProm * 100;
            
            if (porcentajeFlex <= 39) {
                colorClass = 'cupo-amarillo';  // En flexibilidad OK
            } else {
                colorClass = 'cupo-rojo';  // Excedió flexibilidad
            }
        }
        
        // Actualizar elemento
        cupoElem.textContent = this.formatearMoneda(cupoDisponible);
        cupoElem.className = 'cupo-valor ' + colorClass;
    },
    
    // Formatear número como moneda
    formatearMoneda(valor) {
        const numero = parseFloat(valor) || 0;
        const absoluto = Math.abs(numero);
        const signo = numero < 0 ? '-' : '';
        
        // Formatear con separadores de miles
        const formateado = absoluto.toLocaleString('es-AR', {
            minimumFractionDigits: 0,
            maximumFractionDigits: 0
        });
        
        return `${signo}$${formateado}`;
    },
    
    // Obtener estado actual
    getEstado() {
        return {
            visible: this.visible,
            expandida: this.expandida
        };
    }
};

// Inicializar cuando el DOM esté listo
document.addEventListener('DOMContentLoaded', () => {
    BarraSaludFinanciera.init();
});

/**
 * Ubica la barra de info justo debajo de la financiera, midiendo su alto
 * real. Los valores fijos por resolucion fallan en cada celular distinto.
 */
function acomodarBarraInfo() {
    const nav = document.querySelector('nav');
    const sal = document.getElementById('barra-salud-financiera');
    const inf = document.getElementById('barra-info-contextual');
    const gal = document.querySelector('.gallery-container');

    const salVisible = sal && sal.offsetHeight && sal.style.display !== 'none';
    const infVisible = inf && getComputedStyle(inf).display !== 'none' && inf.offsetHeight;

    // Todo se apila desde el final del buscador, en orden
    let y = nav ? nav.getBoundingClientRect().bottom : 0;

    if (salVisible) {
        sal.style.setProperty('top', y + 'px', 'important');
        y += sal.offsetHeight;
    }

    if (infVisible) {
        inf.style.setProperty('top', (y - 2) + 'px', 'important');
        y += inf.offsetHeight - 2;
    }

    // El catalogo arranca debajo de todo, descontando su margen propio
    if (salVisible || infVisible) {
        // Anular el margen propio de la galeria: el espacio lo maneja
        // este calculo, y sumar los dos deja un hueco
        if (gal) gal.style.setProperty('margin-top', '0', 'important');
        document.body.style.setProperty('padding-top', (y + 8) + 'px', 'important');
    } else {
        if (gal) gal.style.removeProperty('margin-top');
        // Sin barras, en celular la barra de arriba cambia de alto (el campo
        // del porcentaje aparece en P.V y agrega un renglon), y el espacio fijo
        // del CSS dejaria una franja vacia o tarjetas tapadas: el catalogo
        // arranca a SEP_SIN_BARRAS del borde del nav, la misma distancia de hoy
        // (170 de CSS contra un nav de 168). En la computadora, como siempre.
        const celular = window.matchMedia && window.matchMedia('(max-width: 768px)').matches;
        if (nav && celular) document.body.style.setProperty('padding-top', (y + SEP_SIN_BARRAS) + 'px');
        else document.body.style.removeProperty('padding-top');
    }
}
const SEP_SIN_BARRAS = 2;

window.acomodarBarraInfo = acomodarBarraInfo;


let tempBarra;
window.addEventListener('resize', () => {
    clearTimeout(tempBarra);
    tempBarra = setTimeout(acomodarBarraInfo, 150);
});

// La barra de arriba (nav) tambien cambia de alto sin que cambie la ventana:
// un icono que aparece tarde (promociones, a los 1,8 s) agrega un renglon y la
// barra del cliente queda donde estaba, encima del buscador. Por eso se
// observa el alto del nav.
// - Solo un cambio de ALTO, no de ancho. La primera medida tambien acomoda:
//   sin cliente no hay mostrar() que ubique el catalogo debajo del nav.
// - Comparte la espera de 150 ms con 'resize': girar el telefono, que cambia
//   las dos cosas, acomoda una sola vez.
// - Sin bucle: acomodarBarraInfo solo mueve cosas de fuera del nav (las dos
//   barras, la galeria y el body) y el nav es fijo, asi que no puede cambiarle
//   el alto. Igual, si algo lo hiciera, como mucho NAV_MAX_ACOMODOS en
//   NAV_VENTANA_MS: despues se deja de observar y queda como sin observador.
//   Cada accion del usuario (tocar, teclear, cambiar un control) vacia la
//   cuenta: alternar P.L/P.V seguido cambia el alto en cada toque y no es un
//   bucle; un bucle no espera al dedo.
// - Sin ResizeObserver (navegadores viejos) no se hace nada: queda como antes.
const NAV_MAX_ACOMODOS = 6;
const NAV_VENTANA_MS = 2000;
if (typeof window.ResizeObserver === 'function') {
    let altoNav = null;
    let acomodosNav = [];
    const obsNav = new ResizeObserver(entradas => {
        const e = entradas[entradas.length - 1];
        const caja = e.borderBoxSize && e.borderBoxSize[0];
        const alto = Math.round(caja ? caja.blockSize : e.contentRect.height);
        if (alto === altoNav) return;
        const primera = altoNav === null;
        altoNav = alto;
        if (!primera) {
            const ahora = Date.now();
            acomodosNav = acomodosNav.filter(t => ahora - t < NAV_VENTANA_MS);
            if (acomodosNav.length >= NAV_MAX_ACOMODOS) {
                obsNav.disconnect();
                console.warn('[Salud Financiera] El alto de la barra de arriba cambia sin parar: se deja de observar');
                return;
            }
            acomodosNav.push(ahora);
        }
        clearTimeout(tempBarra);
        tempBarra = setTimeout(acomodarBarraInfo, 150);
    });
    ['pointerdown', 'keydown', 'change'].forEach(t =>
        document.addEventListener(t, () => { acomodosNav = []; }, true));
    const observarNav = () => {
        const nav = document.querySelector('nav');
        if (nav) obsNav.observe(nav);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', observarNav);
    else observarNav();
}

// Exponer globalmente para uso desde otros scripts
window.BarraSaludFinanciera = BarraSaludFinanciera;

// ============================================
// FUNCIÓN DE PRUEBA (TEMPORAL)
// Para testing, eliminar en producción
// ============================================

window.testSaludFinanciera = function(estado = 'verde') {
    const datosPrueba = {
        verde: {
            nombre: 'FERRETERÍA GOMEZ',
            pgProm3M: 1000000,
            comproMes: 900000,
            saldoTotal: 1100000,
            saldoAnterior: 200000
        },
        amarillo: {
            nombre: 'FERRETERÍA GOMEZ',
            pgProm3M: 100000,
            comproMes: 130000,
            saldoTotal: 150000,
            saldoAnterior: 20000
        },
        rojo: {
            nombre: 'FERRETERÍA GOMEZ',
            pgProm3M: 100000,
            comproMes: 145000,
            saldoTotal: 165000,
            saldoAnterior: 20000
        }
    };
    
    const datos = datosPrueba[estado] || datosPrueba.verde;
    BarraSaludFinanciera.mostrar(datos);
    
    console.log(`[TEST] Mostrando barra en estado: ${estado}`);
};

// La barra de info aparece y desaparece con las busquedas: acomodar
// cuando eso pasa, no solo al mostrar u ocultar la financiera
const obsBarras = new MutationObserver(() => acomodarBarraInfo());
document.addEventListener('DOMContentLoaded', () => {
    const inf = document.getElementById('barra-info-contextual');
    if (inf) obsBarras.observe(inf, { attributes: true, attributeFilter: ['class', 'style'] });
});

console.log('[Salud Financiera] Script cargado. Usa testSaludFinanciera("verde|amarillo|rojo") para probar.');