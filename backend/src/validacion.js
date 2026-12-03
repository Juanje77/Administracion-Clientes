const { z } = require('zod');

// Valida el CUIT/CUIL argentino (11 dígitos + dígito verificador).
function cuitValido(cuit) {
  const d = String(cuit).replace(/\D/g, '');
  if (d.length !== 11) return false;
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const suma = pesos.reduce((acc, p, i) => acc + p * Number(d[i]), 0);
  let dv = 11 - (suma % 11);
  if (dv === 11) dv = 0;
  if (dv === 10) return false;
  return dv === Number(d[10]);
}

const vacioANull = (v) => (typeof v === 'string' && v.trim() === '' ? null : v);
const opcional = (schema) => z.preprocess(vacioANull, schema.nullable().optional());

const clienteSchema = z
  .object({
    razonSocial: z.string().trim().min(2, 'La razón social es obligatoria'),
    cuit: opcional(
      z.string().trim().refine(cuitValido, 'CUIT/CUIL inválido')
    ),
    email: opcional(z.string().trim().email('Email inválido')),
    telefono: opcional(
      z.string().trim().regex(/^[0-9+()\-\s]{6,20}$/, 'Teléfono inválido')
    ),
    direccion: opcional(z.string().trim()),
    ciudad: opcional(z.string().trim()),
    notas: opcional(z.string()),
    estado: z.enum(['ACTIVO', 'INACTIVO', 'POTENCIAL']).default('POTENCIAL'),
    tipoPersona: opcional(z.enum(['FISICA', 'JURIDICA'])),
    condicionIva: opcional(z.string().trim()),
    regimen: opcional(z.string().trim()),
    // Mes (1-12) en que cierra el balance de una sociedad: de él depende cuándo vence su DDJJ de Ganancias.
    cierreMes: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().int().min(1).max(12).nullable()).optional(),
    etiquetas: z.array(z.string().trim().min(1)).max(20).optional(),
    // Claves de las obligaciones del calendario impositivo que tiene este cliente.
    obligaciones: z.array(z.string().trim().min(1)).max(100).optional(),
    // Honorario mensual pactado (en pesos). Vacío = sin abono.
    // Recordatorios por email a este cliente (solo se envían si el administrador los activa en Avisos).
    recordatorios: z.boolean().optional(),
    // Descuento fijo que se le hace a este cliente (en %): se aplica solo a los honorarios que se generan y se le muestra en su cuenta.
    descuentoPorc: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(100).nullable()).optional(),
    descuentoMonto: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(1e9).nullable()).optional(), // o un monto fijo en pesos (si están los dos, manda el monto)
    descuentoMotivo: opcional(z.string().trim().max(120)),
    // Exceptuado del interés por mora
    sinInteres: z.boolean().optional(),
    // Otro cliente que paga los honorarios de este (ej. una familia o un grupo de empresas). Vacío = paga él mismo.
    pagadorId: z.preprocess((v) => (v === '' ? null : v), z.string().min(1).nullable()).optional(),
    // Personas que pueden ver este cliente (solo lo define un administrador).
    responsables: z.array(z.string().min(1)).max(100).optional(),
    abonoMensual: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(1e9).nullable()).optional(),
  })
  .superRefine((c, ctx) => {
    // Datos fiscales obligatorios solo para clientes activos.
    if (c.estado === 'ACTIVO' && c.tipoPersona === 'JURIDICA' && !c.cierreMes) {
      ctx.addIssue({ code: 'custom', path: ['cierreMes'], message: 'Obligatorio para personas jurídicas activas (de él depende el vencimiento de Ganancias)' });
    }
    if (c.estado === 'ACTIVO') {
      for (const campo of ['cuit', 'condicionIva']) {
        if (!c[campo]) {
          ctx.addIssue({ code: 'custom', path: [campo], message: 'Obligatorio para clientes activos' });
        }
      }
    }
  });

const interaccionSchema = z.object({
  tipo: z.enum(['LLAMADA', 'REUNION', 'MENSAJE', 'NOTA']),
  fecha: z.coerce.date().optional(),
  detalle: z.string().trim().min(1, 'El detalle es obligatorio'),
});

const usuarioSchema = z.object({
  nombre: z.string().trim().min(2),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8, 'Mínimo 8 caracteres'),
  rol: z.enum(['ADMIN', 'USUARIO']).default('USUARIO'),
  // Acceso a honorarios, cobros, deudas y montos (los administradores siempre lo tienen).
  verDinero: z.boolean().default(false),
  // 'ASIGNADOS': solo ve los clientes que se le asignen (por defecto en usuarios nuevos). 'TODOS': ve todos.
  accesoClientes: z.enum(['TODOS', 'ASIGNADOS']).default('ASIGNADOS'),
  // % de lo cobrado de sus clientes que se le paga como sueldo (ver Sueldos).
  porcentajeSueldo: z.coerce.number().min(0).max(100).default(0),
});

const usuarioCambiosSchema = z.object({ activo: z.boolean().optional(), verDinero: z.boolean().optional(), accesoClientes: z.enum(['TODOS', 'ASIGNADOS']).optional(), porcentajeSueldo: z.coerce.number().min(0).max(100).optional() })
  .refine((c) => Object.values(c).some((v) => v !== undefined), 'Nada para cambiar');

// Fecha "AAAA-MM-DD" que exista de verdad (rechaza 2026-02-31).
const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (AAAA-MM-DD)')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; // mes 13, día 00, etc. dan fecha inválida (no un error)
  }, 'Fecha inválida');
const periodo = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Período inválido (AAAA-MM)');

const REPETICIONES = ['NINGUNA', 'SEMANAL', 'MENSUAL', 'ANUAL'];
const tareaSchema = z.object({
  clienteId: opcional(z.string().min(1)), // vacío = tarea interna del estudio (sin cliente)
  titulo: z.string().trim().min(2, 'El título es obligatorio').max(200),
  descripcion: opcional(z.string().trim().max(2000)),
  vence: fecha,
  asignadoA: opcional(z.string().min(1)),
  // Tarea de una sola vez (por defecto) o recurrente: al completarla se crea la siguiente.
  repite: z.enum(REPETICIONES).optional(),
});
const tareaCambiosSchema = tareaSchema.partial().extend({ hecha: z.boolean().optional() });

const vencimientoSchema = z.object({
  clienteId: z.string().min(1, 'Elige un cliente'),
  impuesto: z.string().trim().min(2, 'El impuesto es obligatorio'),
  periodo,
  vence: fecha,
  notas: opcional(z.string().trim()),
});

const DIGITOS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
const filaCalendarioSchema = z.object({
  seccion: z.string().trim().max(200).default(''),
  obligacion: z.string().trim().min(1, 'Falta la obligación').max(300),
  concepto: z.string().trim().max(500).default(''),
  notas: z.string().trim().max(2000).default(''),
  clave: z.string().trim().min(1).max(300),
  titulo: z.string().trim().min(1).max(500),
  // Fecha de vencimiento para cada último dígito del CUIT (null = no vence/no informado).
  fechas: z.object(Object.fromEntries(DIGITOS.map((d) => [d, fecha.nullable()]))),
});
const calendarioSchema = z.object({
  filas: z.array(filaCalendarioSchema).min(1, 'El calendario no tiene filas').max(300),
});

const monto = z.coerce.number({ message: 'Monto inválido' }).positive('El monto debe ser mayor a 0').max(1e9, 'Monto demasiado grande')
  .transform((n) => Math.round(n * 100) / 100);

const honorarioSchema = z.object({
  clienteId: z.string().min(1, 'Elige un cliente'),
  periodo,
  concepto: z.string().trim().min(2, 'El concepto es obligatorio').max(200),
  monto, // precio de lista; si hay descuento, el monto a cobrar queda neto
  // Descuento: en % o en pesos (se muestra al cliente en su cuenta corriente)
  descuentoPorc: z.coerce.number().min(0).max(100).optional(),
  descuento: z.coerce.number().min(0).max(1e9).optional(),
  descuentoMotivo: opcional(z.string().trim().max(120)),
});
const honorarioCambiosSchema = z.object({
  concepto: z.string().trim().min(2).max(200).optional(),
  monto: monto.optional(), // monto neto a cobrar (compatibilidad)
  montoLista: monto.optional(),
  descuentoPorc: z.coerce.number().min(0).max(100).optional(),
  descuento: z.coerce.number().min(0).max(1e9).optional(),
  descuentoMotivo: opcional(z.string().trim().max(120)),
});
// Cambio masivo de abonos mensuales: [{ clienteId, abonoMensual }] ('' o null = sin abono)
const abonosSchema = z.object({
  cambios: z.array(z.object({
    clienteId: z.string().min(1),
    abonoMensual: z.preprocess((v) => (v === '' || v === undefined ? null : v), z.coerce.number().min(0).max(1e9).nullable()),
  })).min(1, 'No hay cambios para guardar').max(1000),
  aplicarAlMes: periodo.optional(), // actualizar también el honorario de ese mes si todavía no se cobró nada
});
const MEDIOS_PAGO = ['EFECTIVO', 'TRANSFERENCIA', 'CHEQUE', 'TARJETA', 'OTRO'];
const pagoSchema = z.object({
  monto,
  fecha: fecha.optional(),
  medio: z.enum(MEDIOS_PAGO).default('TRANSFERENCIA'),
  nota: opcional(z.string().trim().max(300)),
  // Enviar el recibo por email al cliente al registrar el cobro (por defecto sí, si el cliente tiene email).
  enviarRecibo: z.boolean().optional(),
});

// Pago de sueldo a una persona del equipo (puede ser parcial o un adelanto).
const pagoSueldoSchema = z.object({
  usuarioId: z.string().min(1),
  periodo,
  monto,
  fecha: fecha.optional(),
  nota: opcional(z.string().trim().max(300)),
});

// Claves de un cliente: un campo ausente no se toca; una cadena vacía lo borra.
const clavesSchema = z.object({
  arca: z.string().max(200).optional(),
  rentas: z.string().max(200).optional(),
});

const CATEGORIAS_DOC = ['CONTRATO', 'PRESUPUESTO', 'FACTURA', 'CONSTANCIA', 'BALANCE', 'OTRO'];

const avisosConfigSchema = z.object({
  equipoActivo: z.boolean(),
  clientesDeuda: z.boolean(),
  clientesVencimientos: z.boolean(),
  diasEntreAvisosDeuda: z.coerce.number().int().min(1).max(90),
  diasAnticipoVencimiento: z.coerce.number().int().min(1).max(15),
  textoPago: z.string().trim().max(600).default(''),
});

// Datos de pago del estudio. El CBU, si se carga, tiene 22 dígitos (se aceptan espacios y guiones).
const datosPagoSchema = z.object({
  titular: z.string().trim().max(120).default(''),
  banco: z.string().trim().max(80).default(''),
  cbu: z.string().trim().default('').transform((v) => v.replace(/[\s-]/g, '')).refine((v) => v === '' || /^\d{22}$/.test(v), 'El CBU debe tener 22 dígitos'),
  alias: z.string().trim().max(40).default(''),
  cuit: z.string().trim().max(20).default(''),
  nota: z.string().trim().max(400).default(''),
});

// Interés por mora (% por mes de atraso)
const moraSchema = z.object({
  activo: z.boolean(),
  tasa: z.coerce.number().min(0).max(100),
});

// Informe de deuda del contribuyente (ARCA + Rentas), cargado a mano o por el bot de consulta
const fechaIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (AAAA-MM-DD)');
const fechaOpc = z.preprocess((v) => (v === '' || v === undefined ? null : v), fechaIso.nullable());
const importeDeuda = z.coerce.number().min(0).max(1e12);
const texto = (max = 120) => z.string().trim().max(max).default('');
const deudaSchema = z.object({
  fecha: fechaIso,
  // deuda de ARCA (Cuentas Tributarias, Monotributo / Autónomos): una fila por impuesto y período
  arca: z.array(z.object({ impuesto: texto(), periodo: texto(40), vencimiento: fechaOpc.optional(), capital: importeDeuda.default(0), intereses: importeDeuda.default(0) })).max(500).default([]),
  // cuotas vencidas de los planes de Mis Facilidades
  planCuotas: z.array(z.object({ plan: texto(40), tipo: texto(), cuota: texto(20), vencimiento: fechaOpc.optional(), importe: importeDeuda.default(0) })).max(500).default([]),
  // saldo restante (informativo) de cada plan vigente
  planes: z.array(z.object({ plan: texto(40), tipo: texto(), saldo: importeDeuda.default(0) })).max(100).default([]),
  // Rentas La Pampa: una fila por cuota; si el vencimiento ya pasó es deuda vencida, si no, "lo que viene"
  rentas: z.array(z.object({ rubro: texto(), objeto: texto(60), cuota: texto(40), vencimiento: fechaOpc.optional(), total: importeDeuda.default(0) })).max(1000).default([]),
  // otros vencimientos próximos que no salen de las tablas de arriba (ARCA)
  proximos: z.array(z.object({ fecha: fechaIso, detalle: texto(160), importe: z.preprocess((v) => (v === '' || v === undefined ? null : v), importeDeuda.nullable()).optional() })).max(200).default([]),
  // fuentes que no se pudieron consultar: no suman y se avisan en el informe
  noConsultado: z.array(z.object({ fuente: texto(80), motivo: texto(200) })).max(10).default([]),
});

// Importar lo copiado de las pantallas de ARCA / Rentas (el resultado se revisa y se guarda aparte)
const importarDeudaSchema = z.object({
  tipo: z.enum(['sct', 'rentas-listado', 'rentas-cuotas', 'planes-lista', 'plan']),
  texto: z.string().min(2).max(2_000_000),
  fecha: fechaIso,
  codigo: z.string().max(40).optional(),
  rubro: z.string().trim().max(120).optional(),
  objeto: z.string().trim().max(60).optional(),
  plan: z.string().trim().max(40).optional(),
  tipoPlan: z.string().trim().max(120).optional(),
});

const passwordSchema = z.object({
  actual: z.string().min(1, 'Ingresa tu contraseña actual'),
  nueva: z.string().min(8, 'Mínimo 8 caracteres'),
});

module.exports = {
  cuitValido, clienteSchema, interaccionSchema, usuarioSchema, usuarioCambiosSchema,
  tareaSchema, tareaCambiosSchema, vencimientoSchema, calendarioSchema, passwordSchema, periodo,
  honorarioSchema, honorarioCambiosSchema, abonosSchema, pagoSchema, pagoSueldoSchema, clavesSchema, datosPagoSchema, moraSchema, deudaSchema, importarDeudaSchema, CATEGORIAS_DOC, avisosConfigSchema,
};
