"""Package de configuration Django pour ClairLivre (compatibilité PyMySQL -> MySQLdb)."""

try:
    import pymysql

    pymysql.install_as_MySQLdb()
except ImportError:
    pass
