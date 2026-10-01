fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("{}", dexera_api::openapi().to_pretty_json()?);
    Ok(())
}
